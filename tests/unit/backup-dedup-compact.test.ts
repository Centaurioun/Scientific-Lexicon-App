import { afterEach, describe, expect, it, vi } from 'vitest';
import * as changesModule from '@/domain/changes';
import * as schemaModule from '@/domain/schema';
import {
  computeBackupSnapshotDigest,
  createBackup,
  isVerifiedBackupEnvelope,
  MAX_BACKUP_FILE_BYTES,
  MAX_BACKUP_JSON_DEPTH,
  parseBackupFileText,
  serializeBackupFile,
  validateAnyBackup,
  validateBackupV2,
  type AnyBackupEnvelope,
} from '@/domain/backup';
import { createBackupV1 } from '@/domain/schema-v1';
import { buildFrozenLegacyV1PopulatedSnapshot } from '@/domain/block02-legacy-v1-fixtures';
import {
  approveReplaceLibrary,
  approveRestore,
  replaceNonEmptyLibrary,
  restoreEmptyLibrary,
} from '@/application/library';
import type { RecoveryRepository } from '@/domain/repository';
import {
  createEmptySnapshot,
  type Concept,
  type Expression,
  type LibrarySnapshot,
  type Provenance,
} from '@/domain/schema';
import {
  conceptFixture,
  expressionFixture,
  provenanceFixture,
  snapshotFixture,
} from '../fixtures/canonical-v2';

const TS = '2026-11-27T11:30:00.000Z';

function makeSampleSnapshot(): LibrarySnapshot {
  return snapshotFixture({
    libraryRevision: 3,
    concepts: [conceptFixture('c1', { revision: 1, createdAt: TS, updatedAt: TS })],
    expressions: [
      expressionFixture('e1', 'c1', 'TNF-α', { revision: 1, createdAt: TS, updatedAt: TS }),
      expressionFixture('e2', 'c1', 'tümör nekroz faktörü alfa', {
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
        updatedAt: TS,
      }),
    ],
    provenance: [
      provenanceFixture('p1', 'e1', { createdAt: TS }),
      provenanceFixture('p2', 'e2', { createdAt: TS }),
    ],
  });
}

function buildSyntheticScaleSnapshot(expressionCount: number): LibrarySnapshot {
  const conceptCount = Math.floor(expressionCount / 2);
  const concepts: Concept[] = new Array(conceptCount);
  const expressions: Expression[] = new Array(expressionCount);
  const provenance: Provenance[] = new Array(expressionCount);

  for (let i = 0; i < conceptCount; i += 1) {
    const cid = `c-${String(i).padStart(6, '0')}`;
    concepts[i] = conceptFixture(cid, { revision: 1, createdAt: TS });

    const eidEn = `e-${String(i).padStart(6, '0')}-en`;
    const eidTr = `e-${String(i).padStart(6, '0')}-tr`;

    expressions[i * 2] = expressionFixture(eidEn, cid, `Synthetic_Periodontal_Biomarker_${i}_EN`, {
      createdAt: TS,
    });
    provenance[i * 2] = provenanceFixture(`p-${eidEn}`, eidEn, { createdAt: TS });

    expressions[i * 2 + 1] = expressionFixture(
      eidTr,
      cid,
      `Sentetik_Periodontal_Biyobelirteç_${i}_TR`,
      { language: { kind: 'language', tag: 'tr' }, createdAt: TS },
    );
    provenance[i * 2 + 1] = provenanceFixture(`p-${eidTr}`, eidTr, { createdAt: TS });
  }

  return {
    ...createEmptySnapshot(),
    libraryRevision: 42,
    concepts,
    expressions,
    provenance,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('backup deduplication, verified envelope WeakSet, and compact JSON', () => {
  it('runs canonicalJson and LibrarySnapshotBaseSchema.parse at most once in createBackup, validateBackupV2, validateAnyBackup, and computeBackupSnapshotDigest', async () => {
    const snap = makeSampleSnapshot();

    const canonicalSpy = vi.spyOn(changesModule, 'canonicalJson');
    const deepFreezeSpy = vi.spyOn(changesModule, 'deepFreeze');
    const cloneFreezeSpy = vi.spyOn(changesModule, 'cloneAndFreezeJson');
    const parseBaseSpy = vi.spyOn(schemaModule.LibrarySnapshotBaseSchema, 'parse');

    // 1. createBackup: 1 canonicalJson, 1 LibrarySnapshotBaseSchema.parse
    const backup = await createBackup(snap);
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(isVerifiedBackupEnvelope(backup)).toBe(true);
    expect(Object.isFrozen(backup)).toBe(true);
    expect(Object.isFrozen(backup.snapshot)).toBe(true);
    expect(Object.isFrozen(backup.snapshot.expressions)).toBe(true);

    // 2. computeBackupSnapshotDigest: 1 canonicalJson, 0 deepFreeze/cloneAndFreezeJson, exact digest parity
    canonicalSpy.mockClear();
    deepFreezeSpy.mockClear();
    cloneFreezeSpy.mockClear();
    parseBaseSpy.mockClear();

    const digestOnly = await computeBackupSnapshotDigest(snap);
    expect(digestOnly).toBe(backup.digest);
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(deepFreezeSpy).not.toHaveBeenCalled();
    expect(cloneFreezeSpy).not.toHaveBeenCalled();

    // 3. validateBackupV2 on unverified plain copy: 1 canonicalJson, 1 LibrarySnapshotBaseSchema.parse
    const unverifiedCopy = JSON.parse(JSON.stringify(backup));
    canonicalSpy.mockClear();
    parseBaseSpy.mockClear();

    const validatedV2 = await validateBackupV2(unverifiedCopy);
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(validatedV2.digest).toBe(backup.digest);
    expect(isVerifiedBackupEnvelope(validatedV2)).toBe(true);

    // 4. validateAnyBackup on unverified plain copy: 1 canonicalJson, 1 LibrarySnapshotBaseSchema.parse
    const unverifiedCopy2 = JSON.parse(JSON.stringify(backup));
    canonicalSpy.mockClear();
    parseBaseSpy.mockClear();

    const validatedAny = await validateAnyBackup(unverifiedCopy2);
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(validatedAny.digest).toBe(backup.digest);
    expect(isVerifiedBackupEnvelope(validatedAny)).toBe(true);
  });

  it('reuses verified envelopes in O(1) across UI, application, and repository restore layers without re-validating', async () => {
    const snap = makeSampleSnapshot();
    const backup = await createBackup(snap);
    const serialized = serializeBackupFile(backup);

    const canonicalSpy = vi.spyOn(changesModule, 'canonicalJson');
    const parseBaseSpy = vi.spyOn(schemaModule.LibrarySnapshotBaseSchema, 'parse');

    // Layer 1 (UI / BackupPanel): parseBackupFileText validates once
    const parsedFromFile = await parseBackupFileText(serialized);
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(isVerifiedBackupEnvelope(parsedFromFile)).toBe(true);

    // Layer 2 (application/library.ts) + Layer 3 (repository calling validateAnyBackup)
    const repoRestoreEmpty = vi.fn(async (env: AnyBackupEnvelope) => {
      const repoValidated = await validateAnyBackup(env);
      expect(repoValidated).toBe(parsedFromFile);
      return { status: 'applied' as const, revision: 4, generation: 'gen-restored' };
    });
    const repoReplaceLibrary = vi.fn(async (env: AnyBackupEnvelope) => {
      const repoValidated = await validateAnyBackup(env);
      expect(repoValidated).toBe(parsedFromFile);
      return { status: 'applied' as const, revision: 5, generation: 'gen-replaced' };
    });
    const fakeRepo: RecoveryRepository = {
      snapshot: async () => createEmptySnapshot(),
      apply: async () => ({ status: 'invalid', reason: 'unused' }),
      restoreEmpty: repoRestoreEmpty,
      replaceLibrary: repoReplaceLibrary,
    };

    const restoreResult = await restoreEmptyLibrary(
      fakeRepo,
      parsedFromFile,
      approveRestore(parsedFromFile),
    );
    expect(restoreResult.status).toBe('applied');
    expect(repoRestoreEmpty).toHaveBeenCalledTimes(1);

    const replaceResult = await replaceNonEmptyLibrary(
      fakeRepo,
      parsedFromFile,
      approveReplaceLibrary({
        targetBackup: parsedFromFile,
        targetKind: 'restore-backup',
        currentLibraryGeneration: snap.libraryGeneration,
        currentLibraryRevision: snap.libraryRevision,
        currentBackupDigest: backup.digest,
        acknowledgedCurrentBackupDownload: true,
        typedConfirmation: 'REPLACE 1 CONCEPTS 2 EXPRESSIONS 0 SOURCES',
      }),
    );
    expect(replaceResult.status).toBe('applied');
    expect(repoReplaceLibrary).toHaveBeenCalledTimes(1);

    // Across all 3 layers (UI + restoreEmptyLibrary + replaceNonEmptyLibrary + repo),
    // canonicalJson and LibrarySnapshotBaseSchema.parse ran ONLY ONCE total (during parseBackupFileText).
    // Note: approveReplaceLibrary calls parseReplaceLibraryApproval (which calls canonicalJson on the small approval object),
    // so LibrarySnapshotBaseSchema.parse must remain strictly 1 and validateAnyBackup on verified references must not re-parse.
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
  });

  it('registers verified v1 envelopes in the WeakSet and rejects verified v1 envelopes passed to validateBackupV2', async () => {
    const v1Backup = await createBackupV1(buildFrozenLegacyV1PopulatedSnapshot());
    expect(isVerifiedBackupEnvelope(v1Backup)).toBe(false);

    const validatedV1 = await validateAnyBackup(v1Backup);
    expect(validatedV1.version).toBe(1);
    expect(isVerifiedBackupEnvelope(validatedV1)).toBe(true);

    // Second call returns the exact verified reference in O(1)
    const validatedV1Again = await validateAnyBackup(validatedV1);
    expect(validatedV1Again).toBe(validatedV1);

    // Passing a verified v1 envelope to validateBackupV2 must fail closed
    await expect(validateBackupV2(validatedV1)).rejects.toThrow();
  });

  it('rejects shallow-cloned or tampered copies fail-closed across validateAnyBackup, restoreEmptyLibrary, and replaceNonEmptyLibrary', async () => {
    const snap = makeSampleSnapshot();
    const verified = await createBackup(snap);
    expect(isVerifiedBackupEnvelope(verified)).toBe(true);

    // Attempting in-place mutation throws because the envelope is deeply frozen
    expect(() => {
      (verified as { digest: string }).digest = '0'.repeat(64);
    }).toThrow(TypeError);
    expect(() => {
      (verified.snapshot as { libraryRevision: number }).libraryRevision = 999;
    }).toThrow(TypeError);

    // Shallow clone is NOT in the WeakSet and triggers full validation
    const shallowClone = { ...verified };
    expect(isVerifiedBackupEnvelope(shallowClone)).toBe(false);

    const parseBaseSpy = vi.spyOn(schemaModule.LibrarySnapshotBaseSchema, 'parse');
    const revalidated = await validateAnyBackup(shallowClone);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(revalidated.digest).toBe(verified.digest);

    // Tampered copies fail closed everywhere
    const tamperedSnapshot = {
      ...verified,
      snapshot: { ...verified.snapshot, libraryRevision: 99 },
    };
    const tamperedDigest = {
      ...verified,
      digest: '0'.repeat(64),
    };
    expect(isVerifiedBackupEnvelope(tamperedSnapshot)).toBe(false);
    expect(isVerifiedBackupEnvelope(tamperedDigest)).toBe(false);

    await expect(validateAnyBackup(tamperedSnapshot)).rejects.toThrow(/digest/i);
    await expect(validateAnyBackup(tamperedDigest)).rejects.toThrow(/digest/i);

    const restoreSpy = vi.fn(async () => ({
      status: 'applied' as const,
      revision: 1,
      generation: 'g',
    }));
    const replaceSpy = vi.fn(async () => ({
      status: 'applied' as const,
      revision: 1,
      generation: 'g',
    }));
    const fakeRepo: RecoveryRepository = {
      snapshot: async () => createEmptySnapshot(),
      apply: async () => ({ status: 'invalid', reason: 'unused' }),
      restoreEmpty: restoreSpy,
      replaceLibrary: replaceSpy,
    };

    const restoreTampered = await restoreEmptyLibrary(
      fakeRepo,
      tamperedSnapshot,
      approveRestore(verified),
    );
    expect(restoreTampered.status).toBe('invalid');
    expect(restoreSpy).not.toHaveBeenCalled();

    const replaceTampered = await replaceNonEmptyLibrary(
      fakeRepo,
      tamperedSnapshot,
      approveReplaceLibrary({
        targetBackup: verified,
        targetKind: 'restore-backup',
        currentLibraryGeneration: snap.libraryGeneration,
        currentLibraryRevision: snap.libraryRevision,
        currentBackupDigest: verified.digest,
        acknowledgedCurrentBackupDownload: true,
        typedConfirmation: 'REPLACE 1 CONCEPTS 2 EXPRESSIONS 0 SOURCES',
      }),
    );
    expect(replaceTampered.status).toBe('invalid');
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it('rejects non-plain objects, undefined values, non-finite numbers, circular references, forbidden prototype keys, and excessive depth in tree check', async () => {
    const snap = makeSampleSnapshot();
    const backup = await createBackup(snap);

    // Non-plain objects
    await expect(validateAnyBackup({ ...backup, extra: new Date() })).rejects.toThrow(/non-plain/i);
    await expect(validateAnyBackup({ ...backup, extra: new Map() })).rejects.toThrow(/non-plain/i);
    await expect(validateAnyBackup({ ...backup, extra: new Set() })).rejects.toThrow(/non-plain/i);

    // Undefined values (property & array element)
    await expect(validateAnyBackup({ ...backup, extra: undefined })).rejects.toThrow(/undefined/i);
    await expect(validateAnyBackup({ ...backup, extra: [undefined] })).rejects.toThrow(/undefined/i);

    // Non-finite numbers
    await expect(validateAnyBackup({ ...backup, extra: Number.NaN })).rejects.toThrow(/non-finite/i);
    await expect(validateAnyBackup({ ...backup, extra: Number.POSITIVE_INFINITY })).rejects.toThrow(/non-finite/i);

    // Circular object & circular array
    const circularObj: Record<string, unknown> = { ...backup };
    circularObj.self = circularObj;
    await expect(validateAnyBackup(circularObj)).rejects.toThrow(/circular/i);

    const circularArr: unknown[] = [];
    circularArr.push(circularArr);
    await expect(validateAnyBackup({ ...backup, extra: circularArr })).rejects.toThrow(/circular/i);

    // Forbidden prototype keys
    const protoPolluted = JSON.parse('{"__proto__":{"polluted":true}}');
    await expect(validateAnyBackup(protoPolluted)).rejects.toThrow(/forbidden prototype key/i);
    await expect(validateAnyBackup({ constructor: {} })).rejects.toThrow(/forbidden prototype key/i);
    await expect(validateAnyBackup({ prototype: {} })).rejects.toThrow(/forbidden prototype key/i);

    // Excessive nesting depth
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i <= MAX_BACKUP_JSON_DEPTH; i += 1) {
      deep = { nested: deep };
    }
    await expect(validateAnyBackup(deep)).rejects.toThrow(/maximum nesting depth/i);
  });

  it('outputs compact JSON with zero indentation whitespace, preserves exact digest parity with pretty-printed JSON, and enforces MAX_BACKUP_FILE_BYTES', async () => {
    const snap = makeSampleSnapshot();
    const backup = await createBackup(snap);

    const compact = serializeBackupFile(backup);
    const pretty = JSON.stringify(backup, null, 2);

    expect(compact).toBe(JSON.stringify(backup));
    expect(compact).not.toContain('\n  ');
    expect(compact.length).toBeLessThan(pretty.length);

    // Compact round-trip digest parity
    const fromCompact = await parseBackupFileText(compact);
    expect(fromCompact.digest).toBe(backup.digest);
    expect(fromCompact.snapshot).toEqual(backup.snapshot);

    // Legacy pretty-printed round-trip digest parity
    const fromPretty = await parseBackupFileText(pretty);
    expect(fromPretty.digest).toBe(backup.digest);
    expect(fromPretty.snapshot).toEqual(backup.snapshot);
  });

  it('achieves compact size reduction (~6.51 MB vs ~10.03 MB) and O(1) cross-layer validation on buildSyntheticScaleSnapshot(10000)', async () => {
    const snap10k = buildSyntheticScaleSnapshot(10_000);

    const t0Create = performance.now();
    const backup10k = await createBackup(snap10k);
    const createMs = performance.now() - t0Create;

    const t0Serialize = performance.now();
    const compactStr = serializeBackupFile(backup10k);
    const serializeMs = performance.now() - t0Serialize;

    const compactBytes = new TextEncoder().encode(compactStr).byteLength;
    const prettyBytes = new TextEncoder().encode(JSON.stringify(backup10k, null, 2)).byteLength;

    expect(compactBytes).toBeLessThan(MAX_BACKUP_FILE_BYTES);
    expect(compactBytes).toBeLessThan(Math.floor(prettyBytes * 0.7));

    const canonicalSpy = vi.spyOn(changesModule, 'canonicalJson');
    const parseBaseSpy = vi.spyOn(schemaModule.LibrarySnapshotBaseSchema, 'parse');

    const t0Parse = performance.now();
    const parsed10k = await parseBackupFileText(compactStr);
    const parseMs = performance.now() - t0Parse;

    const t0Downstream = performance.now();
    const appValidated = await validateAnyBackup(parsed10k);
    const repoValidated = await validateAnyBackup(appValidated);
    const downstreamMs = performance.now() - t0Downstream;

    expect(repoValidated).toBe(parsed10k);
    expect(parsed10k.digest).toBe(backup10k.digest);
    expect(canonicalSpy).toHaveBeenCalledTimes(1);
    expect(parseBaseSpy).toHaveBeenCalledTimes(1);
    expect(downstreamMs).toBeLessThan(50);

    console.info(
      JSON.stringify({
        probe: 'BACKUP_DEDUP_COMPACT_10K',
        createMs: Math.round(createMs),
        serializeMs: Math.round(serializeMs),
        parseMs: Math.round(parseMs),
        downstream2LayerValidateMs: Number(downstreamMs.toFixed(3)),
        compactBytes,
        prettyBytes,
        savedBytes: prettyBytes - compactBytes,
        sizeReductionPct: Number((((prettyBytes - compactBytes) / prettyBytes) * 100).toFixed(2)),
      }),
    );
  }, 30_000);
});
