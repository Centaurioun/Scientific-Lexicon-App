import { describe, expect, it, vi } from 'vitest';
import * as changesModule from '@/domain/changes';
import { canonicalJson, digest, digestCanonicalJson } from '@/domain/changes';
import {
  createBackup,
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_JSON_DEPTH,
  MAX_BACKUP_JSON_KEYS,
  parseBackupFileText,
  serializeBackupFile,
  validateAnyBackup,
  validateBackup,
  validateBackupV2,
} from '@/domain/backup';
import { formatExport, selectExportRows } from '@/application/exchange';
import {
  createEmptySnapshot,
  LibrarySnapshotBaseSchema,
  type Concept,
  type Expression,
  type LibrarySnapshot,
  type Provenance,
} from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, FIXTURE_GENERATION, provenanceFixture, snapshotFixture } from '../fixtures/canonical-v2';

vi.mock('@/domain/changes', { spy: true });

const TS = '2026-11-26T12:00:00.000Z';

function makeRichSnapshot(): LibrarySnapshot {
  const docText = 'Periodontal TNF-α expression increased.';
  const start = docText.indexOf('TNF-α');
  const end = start + 'TNF-α'.length;

  return snapshotFixture({
    libraryRevision: 2,
    concepts: [conceptFixture('c1', { revision: 1 })],
    expressions: [
      expressionFixture('e1', 'c1', 'TNF-α', { revision: 1 }),
      expressionFixture('e2', 'c1', 'tümör nekroz faktörü alfa', { language: { kind: 'language', tag: 'tr' } }),
    ],
    assertions: [assertionFixture('a1', 'e1', 'TNF-α', 1, TS)],
    provenance: [
      provenanceFixture('p1', 'e1', { kind: 'reviewed-candidate', source: { documentId: 'doc1', runId: 'run1', start, end } }),
      provenanceFixture('p2', 'e2'),
    ],
    documents: [{ id: 'doc1', title: 'Synthetic Study', text: docText, createdAt: TS }],
    runs: [
      {
        id: 'run1',
        documentId: 'doc1',
        algorithmVersion: 's1-grammar-1+s1-boundary-v1',
        libraryRevision: 1,
        createdAt: TS,
        occurrences: [
          {
            id: `occ:${start}:${end}`,
            start,
            end,
            surface: 'TNF-α',
            expressionIds: ['e1'],
            conceptIds: ['c1'],
            state: 'known-form',
            resolvedConceptId: 'c1',
          },
        ],
      },
    ],
    batches: [{ batchId: 'b1', digest: 'a'.repeat(64), appliedRevision: 1, generation: FIXTURE_GENERATION, originSchemaVersion: 2, replayable: true }],
    audit: [
      {
        id: 'audit:b1:op1',
        batchId: 'b1',
        opId: 'op1',
        kind: 'createConcept',
        recordIds: ['c1', 'e1', 'p1'],
        actor: 'local-user',
        approvedAt: TS,
        appliedRevision: 1,
      },
    ],
  });
}

describe('complete portable backup validation (C2)', () => {
  it('accepts the exact earlier v2 staged-import reference shape without changing its original digest', async () => {
    const earlierExternalRef = {
      origin: 'staged-import' as const,
      importFormat: 'csv' as const,
      fileDigest: 'a'.repeat(64),
      mappingDigest: 'b'.repeat(64),
      rowIndex: 7,
      sourceLabel: 'User-reviewed CSV import',
    };
    const snapshot = snapshotFixture({
      libraryRevision: 1,
      concepts: [conceptFixture('c-import')],
      expressions: [expressionFixture('e-import', 'c-import', 'Imported example')],
      provenance: [provenanceFixture('p-import', 'e-import', {
        kind: 'staged-import',
        source: null,
        externalRef: earlierExternalRef,
      })],
    });
    const originalDigest = await digest(snapshot);
    const earlierV2File = JSON.stringify({
      format: 'termforge-backup',
      version: 2,
      scope: 'canonical-library-only',
      snapshot,
      digest: originalDigest,
    });

    const validated = await parseBackupFileText(earlierV2File);
    const migratedProvenance = validated.snapshot.provenance[0];
    expect(migratedProvenance.kind).toBe('staged-import');
    if (migratedProvenance.kind !== 'staged-import') throw new Error('Earlier import provenance changed kind.');
    expect(validated.digest).toBe(originalDigest);
    expect(migratedProvenance.externalRef).toEqual(earlierExternalRef);
    expect(migratedProvenance.externalRef).not.toHaveProperty('rowId');
    expect(migratedProvenance.externalRef).not.toHaveProperty('reviewedAction');
    expect(migratedProvenance.externalRef).not.toHaveProperty('targetConceptId');
  });

  it('creates a termforge-backup v2 envelope and round-trips exact canonical snapshot', async () => {
    const snap = makeRichSnapshot();
    const backup = await createBackup(snap);

    expect(backup.format).toBe('termforge-backup');
    expect(backup.version).toBe(2);
    expect(backup.digest).toMatch(/^[0-9a-f]{64}$/);

    const validated = await validateBackup(JSON.parse(JSON.stringify(backup)));
    expect(validated.snapshot).toEqual(backup.snapshot);
    expect(validated.digest).toBe(backup.digest);
  });

  it('refuses to offer a backup larger than the parser can restore and rejects oversized text before JSON parsing', async () => {
    const largeSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      documents: Array.from({ length: 90 }, (_, index) => ({
        id: `doc-${index}`,
        title: `Synthetic retained source ${index}`,
        text: 'x'.repeat(200_000),
        createdAt: TS,
      })),
    };
    const backup = await createBackup(largeSnapshot);
    expect(() => serializeBackupFile(backup)).toThrow(/maximum restore size|maximum recoverable backup size/i);

    await expect(parseBackupFileText('x'.repeat(MAX_BACKUP_FILE_BYTES + 1))).rejects.toThrow(
      /maximum parse limit/i,
    );
  });

  it('keeps generated backup size within the restore limit and round-trips a verified snapshot', async () => {
    const backup = await createBackup(makeRichSnapshot());
    const serialized = serializeBackupFile(backup);
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(MAX_BACKUP_FILE_BYTES);
    const restored = await parseBackupFileText(serialized);
    expect(restored.digest).toBe(backup.digest);
    expect(restored.snapshot).toEqual(backup.snapshot);
  });

  it('rejects wrong digest, unsupported version, unknown fields, non-JSON, presentation exports, duplicate IDs, orphan expressions, bad spans, and invalid history', async () => {
    const snap = makeRichSnapshot();
    const backup = await createBackup(snap);

    // Wrong digest
    await expect(validateBackup({ ...backup, digest: '0'.repeat(64) })).rejects.toThrow(/digest/i);

    // Unsupported future version
    await expect(validateBackup({ ...backup, version: 3 })).rejects.toThrow();

    // Unknown extra field
    await expect(validateBackup({ ...backup, unexpected: true })).rejects.toThrow();

    // Presentation export JSON rejected as backup
    const rows = selectExportRows(snap, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    const presentationExport = JSON.parse(formatExport(rows, 'json'));
    await expect(validateBackup(presentationExport)).rejects.toThrow();

    // Non-JSON value rejected
    await expect(validateBackup({ ...backup, badDate: new Date() })).rejects.toThrow();

    // Duplicate IDs rejected
    const dupSnap: LibrarySnapshot = {
      ...snap,
      concepts: [...snap.concepts, snap.concepts[0]],
    };
    await expect(validateBackup({ ...backup, snapshot: dupSnap })).rejects.toThrow(/duplicate/i);

    // Orphan expression rejected
    const orphanSnap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      expressions: [snap.expressions[0]],
    };
    await expect(validateBackup({ ...backup, snapshot: orphanSnap })).rejects.toThrow(/orphan|concept/i);

    // Invalid retained span surface mismatch rejected
    const badSpanSnap: LibrarySnapshot = {
      ...snap,
      documents: [{ ...snap.documents[0], text: 'Completely different text of same length.' }],
    };
    await expect(validateBackup({ ...backup, snapshot: badSpanSnap })).rejects.toThrow(/slice|surface/i);

    // Invalid history (batch appliedRevision > libraryRevision) rejected
    const badHistSnap: LibrarySnapshot = {
      ...snap,
      batches: [{ batchId: 'b9', digest: 'b'.repeat(64), appliedRevision: 99, generation: FIXTURE_GENERATION, originSchemaVersion: 2, replayable: true }],
    };
    await expect(validateBackup({ ...backup, snapshot: badHistSnap })).rejects.toThrow(/revision/i);
  });

  it('computes identical SHA-256 hex digest via digestCanonicalJson and digest', async () => {
    const snap = makeRichSnapshot();
    const canonical = canonicalJson(snap);
    const directDigest = await digest(snap);
    const fromCanonical = await digestCanonicalJson(canonical);

    expect(fromCanonical).toBe(directDigest);
    expect(fromCanonical).toMatch(/^[0-9a-f]{64}$/);
  });

  it('executes canonicalJson once in createBackup and returns a deeply frozen envelope with exact pretty-printed output', async () => {
    const snap = makeRichSnapshot();
    const canonicalSpy = vi.mocked(changesModule.canonicalJson);
    const digestCanonicalSpy = vi.mocked(changesModule.digestCanonicalJson);
    const schemaParseSpy = vi.spyOn(LibrarySnapshotBaseSchema, 'parse');

    canonicalSpy.mockClear();
    digestCanonicalSpy.mockClear();
    schemaParseSpy.mockClear();

    const backup = await createBackup(snap);

    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(digestCanonicalSpy).toHaveBeenCalledTimes(1);
    expect(schemaParseSpy).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(backup)).toBe(true);
    expect(Object.isFrozen(backup.snapshot)).toBe(true);
    expect(Object.isFrozen(backup.snapshot.concepts)).toBe(true);
    expect(Object.isFrozen(backup.snapshot.concepts[0])).toBe(true);
    expect(serializeBackupFile(backup)).toBe(JSON.stringify(backup, null, 2));
    expect(backup.digest).toBe(await digest(backup.snapshot));

    schemaParseSpy.mockRestore();
  });

  it('executes single tree walk, single LibrarySnapshotBaseSchema.parse, and single canonicalJson in validateAnyBackup and validateBackupV2', async () => {
    const snap = makeRichSnapshot();
    const backup = await createBackup(snap);

    const makeInstrumentedEnvelope = () => {
      const clone = JSON.parse(JSON.stringify(backup)) as Record<string, unknown>;
      let scopeReads = 0;
      let leafReads = 0;
      Object.defineProperty(clone, 'scope', {
        enumerable: true,
        get() {
          scopeReads += 1;
          return 'canonical-library-only';
        },
      });
      const snapObj = clone.snapshot as Record<string, unknown>;
      const generationValue = snapObj.libraryGeneration;
      Object.defineProperty(snapObj, 'libraryGeneration', {
        enumerable: true,
        get() {
          leafReads += 1;
          return generationValue;
        },
      });
      return {
        envelope: clone,
        getCounts: () => ({ scopeReads, leafReads }),
      };
    };

    const canonicalSpy = vi.mocked(changesModule.canonicalJson);
    const digestCanonicalSpy = vi.mocked(changesModule.digestCanonicalJson);
    const schemaParseSpy = vi.spyOn(LibrarySnapshotBaseSchema, 'parse');

    // validateAnyBackup: 1 tree walk + 1 outer parse (scopeReads = 2), 1 tree walk + 1 snapshot parse (leafReads = 2)
    canonicalSpy.mockClear();
    digestCanonicalSpy.mockClear();
    schemaParseSpy.mockClear();
    const anyTarget = makeInstrumentedEnvelope();
    const validatedAny = await validateAnyBackup(anyTarget.envelope);

    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(digestCanonicalSpy).toHaveBeenCalledTimes(1);
    expect(schemaParseSpy).toHaveBeenCalledTimes(1);
    expect(anyTarget.getCounts()).toEqual({ scopeReads: 2, leafReads: 2 });
    expect(Object.isFrozen(validatedAny)).toBe(true);
    expect(Object.isFrozen(validatedAny.snapshot)).toBe(true);
    expect(validatedAny.digest).toBe(backup.digest);
    expect(validatedAny.snapshot).toEqual(backup.snapshot);

    // Direct validateBackupV2: exact same single-pass traversal counts
    canonicalSpy.mockClear();
    digestCanonicalSpy.mockClear();
    schemaParseSpy.mockClear();
    const directTarget = makeInstrumentedEnvelope();
    const validatedDirect = await validateBackupV2(directTarget.envelope);

    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(digestCanonicalSpy).toHaveBeenCalledTimes(1);
    expect(schemaParseSpy).toHaveBeenCalledTimes(1);
    expect(directTarget.getCounts()).toEqual({ scopeReads: 2, leafReads: 2 });
    expect(validatedDirect.digest).toBe(backup.digest);
    expect(validatedDirect.snapshot).toEqual(backup.snapshot);

    schemaParseSpy.mockRestore();
  });

  it('rejects depth, key-budget, forbidden prototype keys, non-plain objects, non-finite numbers, undefined properties, and circular structures fail-closed across validateBackup, validateBackupV2, and validateAnyBackup', async () => {
    const snap = makeRichSnapshot();
    const backup = await createBackup(snap);
    const validators = [validateBackup, validateBackupV2, validateAnyBackup];

    // Excessive nesting depth (> MAX_BACKUP_JSON_DEPTH)
    let deepNode: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i <= MAX_BACKUP_JSON_DEPTH; i += 1) {
      deepNode = { child: deepNode };
    }

    // Excessive object key budget (> MAX_BACKUP_JSON_KEYS) via repeated shared non-circular object
    const hundredKeys: Record<string, number> = {};
    for (let i = 0; i < 100; i += 1) {
      hundredKeys[`k${i}`] = i;
    }
    const repeatCount = Math.floor(MAX_BACKUP_JSON_KEYS / 100) + 1;
    const tooManyKeys = { ...backup, extra: Array.from({ length: repeatCount }, () => hundredKeys) };

    // Forbidden prototype keys
    const protoPayload = JSON.parse(
      `{"format":"termforge-backup","version":2,"scope":"canonical-library-only","digest":"${backup.digest}","snapshot":{"__proto__":{}}}`,
    );
    const constructorPayload = { ...backup, constructor: 'bad' };
    const prototypePayload = { ...backup, prototype: 'bad' };

    // Non-finite numbers
    const nanPayload = { ...backup, snapshot: { ...snap, libraryRevision: Number.NaN } };
    const infPayload = { ...backup, snapshot: { ...snap, libraryRevision: Number.POSITIVE_INFINITY } };

    // Undefined property value
    const undefinedPropPayload = { ...backup, extraUndef: undefined };

    // Non-plain object instances
    const datePayload = { ...backup, badDate: new Date() };
    const mapPayload = { ...backup, badMap: new Map() };
    const setPayload = { ...backup, badSet: new Set() };

    // Unsupported JS primitive/function types
    const fnPayload = { ...backup, badFn: () => 1 };

    // Circular object and circular array
    const circularObj: Record<string, unknown> = { ...backup };
    circularObj.self = circularObj;
    const circularArr: unknown[] = [];
    circularArr.push(circularArr);
    const circularArrPayload = { ...backup, cycle: circularArr };

    for (const validator of validators) {
      await expect(validator({ ...backup, deep: deepNode })).rejects.toThrow(/nesting depth/i);
      await expect(validator(tooManyKeys)).rejects.toThrow(/key budget/i);
      await expect(validator(protoPayload)).rejects.toThrow(/forbidden prototype key/i);
      await expect(validator(constructorPayload)).rejects.toThrow(/forbidden prototype key/i);
      await expect(validator(prototypePayload)).rejects.toThrow(/forbidden prototype key/i);
      await expect(validator(nanPayload)).rejects.toThrow(/non-finite/i);
      await expect(validator(infPayload)).rejects.toThrow(/non-finite/i);
      await expect(validator(undefinedPropPayload)).rejects.toThrow(/undefined/i);
      await expect(validator(datePayload)).rejects.toThrow(/non-plain object/i);
      await expect(validator(mapPayload)).rejects.toThrow(/non-plain object/i);
      await expect(validator(setPayload)).rejects.toThrow(/non-plain object/i);
      await expect(validator(fnPayload)).rejects.toThrow(/function/i);
      await expect(validator(circularObj)).rejects.toThrow(/circular/i);
      await expect(validator(circularArrPayload)).rejects.toThrow(/circular/i);
    }
  });

  it('benchmarks single-pass createBackup and validateAnyBackup on a 10,000-expression synthetic snapshot', async () => {
    const expressionCount = 10_000;
    const conceptCount = expressionCount / 2;
    const concepts: Concept[] = new Array(conceptCount);
    const expressions: Expression[] = new Array(expressionCount);
    const provenance: Provenance[] = new Array(expressionCount);

    for (let i = 0; i < conceptCount; i += 1) {
      const cid = `c-${String(i).padStart(6, '0')}`;
      concepts[i] = conceptFixture(cid, { revision: 1, createdAt: TS });
      const eidEn = `e-${String(i).padStart(6, '0')}-en`;
      const eidTr = `e-${String(i).padStart(6, '0')}-tr`;
      expressions[i * 2] = expressionFixture(eidEn, cid, `Synthetic_Periodontal_Biomarker_${i}_EN`, { createdAt: TS });
      provenance[i * 2] = provenanceFixture(`p-${eidEn}`, eidEn, { createdAt: TS });
      expressions[i * 2 + 1] = expressionFixture(eidTr, cid, `Sentetik_Periodontal_Biyobelirteç_${i}_TR`, {
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
      });
      provenance[i * 2 + 1] = provenanceFixture(`p-${eidTr}`, eidTr, { createdAt: TS });
    }

    const snap10k: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 42,
      concepts,
      expressions,
      provenance,
    };

    const canonicalSpy = vi.mocked(changesModule.canonicalJson);
    const schemaParseSpy = vi.spyOn(LibrarySnapshotBaseSchema, 'parse');

    canonicalSpy.mockClear();
    schemaParseSpy.mockClear();
    const t0Create = performance.now();
    const backup = await createBackup(snap10k);
    const createMs = performance.now() - t0Create;
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(schemaParseSpy).toHaveBeenCalledTimes(1);

    const parsedInput = JSON.parse(serializeBackupFile(backup));

    canonicalSpy.mockClear();
    schemaParseSpy.mockClear();
    const t0Validate = performance.now();
    const validated = await validateAnyBackup(parsedInput);
    const validateMs = performance.now() - t0Validate;
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(schemaParseSpy).toHaveBeenCalledTimes(1);

    expect(validated.digest).toBe(backup.digest);
    expect(validated.snapshot.expressions).toHaveLength(10_000);
    console.info(
      JSON.stringify({
        benchmark: 'BACKUP_SINGLE_PASS_10K',
        createBackupMs: Math.round(createMs),
        validateAnyBackupMs: Math.round(validateMs),
      }),
    );

    schemaParseSpy.mockRestore();
  }, 30000);
});
