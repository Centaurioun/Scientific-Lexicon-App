import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import {
  createBackup,
  formatExport,
  MAX_BACKUP_FILE_BYTES,
  parseBackupFileText,
  selectExportRows,
  serializeBackupFile,
} from '@/application/exchange';
import {
  createWorkspaceBundleEnvelope,
  MAX_WORKSPACE_BUNDLE_BYTES,
  parseAndValidateWorkspaceBundle,
  serializeWorkspaceBundleEnvelope,
} from '@/application/workspace-bundle';
import { buildAdditiveImportPlan } from '@/application/import-planner';
import { applyChange, approveChange, proposeChange } from '@/application/library';
import { inspectLibraryQuality } from '@/application/quality-inspector';
import { evaluateChangeOnSnapshot, type Approval, type ProposedChange } from '@/domain/changes';
import { parseDelimitedText } from '@/domain/delimited-intake';
import type { LibraryRepository } from '@/domain/repository';
import {
  createEmptySnapshot,
  parseLibrarySnapshot,
  type Concept,
  type Expression,
  type LibrarySnapshot,
  type Provenance,
} from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';
import {
  applyStagingMapping,
  STAGING_MAPPING_SCHEMA_VERSION,
  type StagingMappingSpec,
} from '@/domain/staging-mapping';
import {
  buildSuggestedInitialDecisions,
  evaluateStagingReview,
} from '@/domain/staging-review';

const TS = '2026-11-27T11:30:00.000Z';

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

    expressions[i * 2] = expressionFixture(eidEn, cid, `Synthetic_Periodontal_Biomarker_${i}_EN`, { createdAt: TS });
    provenance[i * 2] = provenanceFixture(`p-${eidEn}`, eidEn, { createdAt: TS });

    expressions[i * 2 + 1] = expressionFixture(eidTr, cid, `Sentetik_Periodontal_Biyobelirteç_${i}_TR`, {
      language: { kind: 'language', tag: 'tr' }, createdAt: TS,
    });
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

function build250RowSyntheticCsv(): string {
  const lines = ['grp,term,lang,role,unmapped_col'];
  // 125 groups x 2 rows = 250 rows -> 125 createConcept ops + 125 addExpression ops = 250 total ops
  for (let i = 0; i < 125; i += 1) {
    lines.push(`G-BATCH-${i},Batch_Import_Term_${i}_EN,en,preferred,unmapped_${i}`);
    lines.push(`G-BATCH-${i},Batch_Import_Term_${i}_TR,tr,preferred,unmapped_${i}`);
  }
  return lines.join('\n');
}

describe('WP03 E9: G4 synthetic operational probes (multi-instance CAS, isolated schema upgrade, simulated quota/security errors, 10k and 50k expression scale)', () => {
  it.each(['free', 'A', 'B'] as const)('first writer %s verifies two-instance simultaneous CAS contention against shared state (winner commits, loser receives stale without silent overwrite)', async (first) => {
    let sharedState: LibrarySnapshot = createEmptySnapshot();

    // Keep an unconstrained race and force both commit orders without sleeps.
    let release!: () => void;
    const committed = new Promise<void>(resolve => { release = resolve; });
    class SharedCasInstanceRepository implements LibraryRepository {
      constructor(private readonly tab: 'A' | 'B') {}

      async snapshot(): Promise<LibrarySnapshot> {
        return parseLibrarySnapshot(structuredClone(sharedState));
      }

      async apply(proposal: ProposedChange, approval: Approval) {
        if (first !== 'free' && first !== this.tab) await committed;
        const outcome = evaluateChangeOnSnapshot(sharedState, proposal.payload, approval);
        if (outcome.kind === 'replay') {
          return { status: 'replay' as const, revision: outcome.revision, generation: outcome.generation };
        }
        if (outcome.kind === 'error') {
          return outcome.result;
        }
        sharedState = outcome.nextSnapshot;
        release();
        return { status: 'applied' as const, revision: outcome.nextRevision, generation: outcome.generation };
      }
    }

    const tabA = new SharedCasInstanceRepository('A');
    const tabB = new SharedCasInstanceRepository('B');

    const snapA = await tabA.snapshot();
    const snapB = await tabB.snapshot();
    expect(snapA.libraryRevision).toBe(0);
    expect(snapB.libraryRevision).toBe(0);

    const proposalA = await proposeChange(snapA, {
      schemaVersion: 2,
      libraryGeneration: snapA.libraryGeneration,
      batchId: '00000000-0000-4000-8000-000000000101',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: '00000000-0000-4000-8000-000000000102',
          concept: conceptFixture('00000000-0000-4000-8000-000000000103', { createdAt: TS }),
          firstExpression: expressionFixture('00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-000000000103', 'Tab A Term', { createdAt: TS }),
          provenance: provenanceFixture('00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000104', { createdAt: TS }),
        },
      ],
    });

    const proposalB = await proposeChange(snapB, {
      schemaVersion: 2,
      libraryGeneration: snapB.libraryGeneration,
      batchId: '00000000-0000-4000-8000-000000000201',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: '00000000-0000-4000-8000-000000000202',
          concept: conceptFixture('00000000-0000-4000-8000-000000000203', { createdAt: TS }),
          firstExpression: expressionFixture('00000000-0000-4000-8000-000000000204', '00000000-0000-4000-8000-000000000203', 'Tab B Term', { createdAt: TS }),
          provenance: provenanceFixture('00000000-0000-4000-8000-000000000205', '00000000-0000-4000-8000-000000000204', { createdAt: TS }),
        },
      ],
    });

    const [resA, resB] = await Promise.all([
      applyChange(tabA, proposalA, approveChange(proposalA)),
      applyChange(tabB, proposalB, approveChange(proposalB)),
    ]);

    // Promise.all preserves input order, not completion order.
    const aWon = resA.status === 'applied';
    if (first !== 'free') expect(aWon).toBe(first === 'A');
    expect(aWon ? resA : resB).toEqual({
      status: 'applied', revision: 1, generation: snapA.libraryGeneration,
    });
    expect((aWon ? resB : resA).status).toBe('stale');

    const finalSnap = await tabA.snapshot();
    expect(await tabB.snapshot()).toEqual(finalSnap);
    expect(finalSnap.libraryRevision).toBe(1);
    expect(finalSnap.expressions.map(e => e.text)).toEqual([aWon ? 'Tab A Term' : 'Tab B Term']);
    expect(finalSnap.concepts.map(c => c.id)).toEqual([
      aWon ? '00000000-0000-4000-8000-000000000103' : '00000000-0000-4000-8000-000000000203',
    ]);
    expect(finalSnap.provenance).toHaveLength(1);
  });

  it('keeps canonical v2 snapshots valid through an isolated physical v1 -> v2 upgrade and blocked-connection probe', () => {
    // The v1/v2 number here describes the isolated physical database version.
    interface IsolatedDatabaseV1 {
      version: 1;
      snapshot: LibrarySnapshot;
    }
    interface IsolatedDatabaseV2 {
      version: 2;
      snapshot: LibrarySnapshot;
      additiveDiagnosticIndex: ReadonlyArray<{ expressionId: string; normalizedLength: number }>;
    }

    function runIsolatedV1ToV2Upgrade(
      v1Db: IsolatedDatabaseV1,
      options: { openV1ConnectionsCount: number }
    ): { status: 'blocked-by-open-connection' } | { status: 'upgraded'; db: IsolatedDatabaseV2 } {
      if (options.openV1ConnectionsCount > 0) {
        return { status: 'blocked-by-open-connection' };
      }
      const validatedV1 = parseLibrarySnapshot(v1Db.snapshot);
      return {
        status: 'upgraded',
        db: {
          version: 2,
          snapshot: validatedV1,
          additiveDiagnosticIndex: validatedV1.expressions.map((e) => ({
            expressionId: e.id,
            normalizedLength: e.text.length,
          })),
        },
      };
    }

    const sampleV1: IsolatedDatabaseV1 = {
      version: 1,
      snapshot: buildSyntheticScaleSnapshot(10),
    };

    // 1. Blocked when another tab holds an unclosed v1 connection
    const blocked = runIsolatedV1ToV2Upgrade(sampleV1, { openV1ConnectionsCount: 1 });
    expect(blocked).toEqual({ status: 'blocked-by-open-connection' });

    // 2. Clean additive upgrade once blocking connection closes
    const upgraded = runIsolatedV1ToV2Upgrade(sampleV1, { openV1ConnectionsCount: 0 });
    expect(upgraded.status).toBe('upgraded');
    if (upgraded.status === 'upgraded') {
      expect(upgraded.db.version).toBe(2);
      expect(upgraded.db.snapshot.schemaVersion).toBe(2);
      expect(upgraded.db.additiveDiagnosticIndex).toHaveLength(10);
    }
  });

  it('handles simulated QuotaExceededError and SecurityError fail-closed without silent in-memory fallback', async () => {
    const quotaRepo: LibraryRepository = {
      async snapshot() {
        return createEmptySnapshot();
      },
      async apply() {
        const err = new Error(
          'QuotaExceededError: Simulated IndexedDB storage quota exhausted during commit.'
        );
        err.name = 'QuotaExceededError';
        throw err;
      },
    };

    const securityRepo: LibraryRepository = {
      async snapshot() {
        const err = new Error(
          'SecurityError: Simulated browser storage permission denied (strict privacy mode).'
        );
        err.name = 'SecurityError';
        throw err;
      },
      async apply() {
        throw new Error('SecurityError');
      },
    };

    await expect(securityRepo.snapshot()).rejects.toThrow(/SecurityError/);

    const empty = await quotaRepo.snapshot();
    const proposal = await proposeChange(empty, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: '00000000-0000-4000-8000-000000000301',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: '00000000-0000-4000-8000-000000000302',
          concept: conceptFixture('00000000-0000-4000-8000-000000000303', { createdAt: TS }),
          firstExpression: expressionFixture('00000000-0000-4000-8000-000000000304', '00000000-0000-4000-8000-000000000303', 'Quota Probe Term', { createdAt: TS }),
          provenance: provenanceFixture('00000000-0000-4000-8000-000000000305', '00000000-0000-4000-8000-000000000304', { createdAt: TS }),
        },
      ],
    });

    await expect(applyChange(quotaRepo, proposal, approveChange(proposal))).rejects.toThrow(
      /QuotaExceededError/
    );
  });

  it('refuses to offer a 10k bundle below the byte limit that exceeds the inspector node budget', async () => {
    const bundle = await createWorkspaceBundleEnvelope({
      lexiconSnapshot: buildSyntheticScaleSnapshot(10_000),
      phrasebankSnapshot: null,
    });
    const raw = JSON.stringify(bundle, null, 2);
    expect(new TextEncoder().encode(raw).byteLength).toBeLessThan(MAX_WORKSPACE_BUNDLE_BYTES);
    await expect(parseAndValidateWorkspaceBundle(raw)).rejects.toThrow(/node count/i);
    expect(() => serializeWorkspaceBundleEnvelope(bundle)).toThrow(/node count/i);

    const standalone = await parseBackupFileText(serializeBackupFile(bundle.lexiconBackup));
    expect(standalone.digest).toBe(bundle.lexiconBackup.digest);
  }, 30_000);

  it('measures realistic 10,000 and 50,000 synthetic expression scale for matcher rebuild, 250-op import planning, quality inspection, export projection, and 16 MiB backup limit compliance', async () => {
    const csv250 = build250RowSyntheticCsv();
    const rawStage250 = await parseDelimitedText(csv250, { delimiter: ',' });
    const mappingSpec: StagingMappingSpec = {
      mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
      termColumnIndex: 1,
      languageSource: { kind: 'column', columnIndex: 2, missingPolicy: 'error' },
      roleSource: { kind: 'column', columnIndex: 3, missingPolicy: 'error' },
      groupKeyColumnIndex: 0,
      textTransform: 'trim-collapse-spaces',
    };

    // --- 10,000 Expressions (5,000 Concepts) Probe ---
    const snap10k = buildSyntheticScaleSnapshot(10000);
    const matcher10k = new RevisionCachedRegisteredMatcher();

    const t0Match10k = performance.now();
    const matches10k = await matcher10k.matchForRevision(
      snap10k.libraryGeneration,
      snap10k.libraryRevision,
      'Sample text mentioning Synthetic_Periodontal_Biomarker_42_EN and Sentetik_Periodontal_Biyobelirteç_99_TR in context.',
      snap10k.expressions
    );
    const match10kMs = performance.now() - t0Match10k;
    expect(matches10k).toHaveLength(2);

    const t0Plan10k = performance.now();
    const mapped10k = applyStagingMapping(rawStage250, mappingSpec, snap10k.libraryRevision);
    const decisions10k = buildSuggestedInitialDecisions(mapped10k, snap10k);
    const review10k = evaluateStagingReview(mapped10k, snap10k, decisions10k);
    const plan10k = await buildAdditiveImportPlan(review10k, snap10k, { importFormat: 'csv' });
    const plan10kMs = performance.now() - t0Plan10k;
    expect(plan10k.summary.totalOperations).toBe(250);

    const t0Qual10k = performance.now();
    const qual10k = inspectLibraryQuality(snap10k);
    const qual10kMs = performance.now() - t0Qual10k;
    expect(qual10k.referentialIntegrity.status).toBe('valid');

    const t0Exp10k = performance.now();
    const rows10k = selectExportRows(snap10k, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    const csvExport10k = formatExport(rows10k, 'csv');
    const exp10kMs = performance.now() - t0Exp10k;
    expect(rows10k).toHaveLength(10000);
    expect(csvExport10k.length).toBeGreaterThan(100000);

    const t0Bkp10k = performance.now();
    const bkp10k = await createBackup(snap10k);
    const bkp10kStr = serializeBackupFile(bkp10k);
    const bkp10kBytes = new TextEncoder().encode(bkp10kStr).byteLength;
    const bkp10kMs = performance.now() - t0Bkp10k;
    expect(bkp10kBytes).toBeLessThan(MAX_BACKUP_FILE_BYTES);

    // --- 50,000 Expressions (25,000 Concepts) Probe ---
    const snap50k = buildSyntheticScaleSnapshot(50000);
    const matcher50k = new RevisionCachedRegisteredMatcher();

    const t0Match50k = performance.now();
    const matches50k = await matcher50k.matchForRevision(
      snap50k.libraryGeneration,
      snap50k.libraryRevision,
      'Sample text mentioning Synthetic_Periodontal_Biomarker_42_EN and Sentetik_Periodontal_Biyobelirteç_24999_TR in context.',
      snap50k.expressions
    );
    const match50kMs = performance.now() - t0Match50k;
    expect(matches50k).toHaveLength(2);

    const t0Plan50k = performance.now();
    const mapped50k = applyStagingMapping(rawStage250, mappingSpec, snap50k.libraryRevision);
    const decisions50k = buildSuggestedInitialDecisions(mapped50k, snap50k);
    const review50k = evaluateStagingReview(mapped50k, snap50k, decisions50k);
    const plan50k = await buildAdditiveImportPlan(review50k, snap50k, { importFormat: 'csv' });
    const plan50kMs = performance.now() - t0Plan50k;
    expect(plan50k.summary.totalOperations).toBe(250);

    const t0Qual50k = performance.now();
    const qual50k = inspectLibraryQuality(snap50k);
    const qual50kMs = performance.now() - t0Qual50k;
    expect(qual50k.referentialIntegrity.status).toBe('valid');

    const t0Exp50k = performance.now();
    const rows50k = selectExportRows(snap50k, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    const csvExport50k = formatExport(rows50k, 'csv');
    const exp50kMs = performance.now() - t0Exp50k;
    expect(rows50k).toHaveLength(50000);
    expect(csvExport50k.length).toBeGreaterThan(500000);

    // Measure 50,000-expression backup size and fail-closed 16 MiB boundary behavior
    const t0Bkp50k = performance.now();
    let bkp50kBytes = 0;
    let bkp50kExceeded16MiB = false;
    try {
      const bkp50k = await createBackup(snap50k);
      const bkp50kStr = serializeBackupFile(bkp50k);
      bkp50kBytes = new TextEncoder().encode(bkp50kStr).byteLength;
    } catch (err) {
      bkp50kExceeded16MiB = true;
      expect(err instanceof Error ? err.message : '').toMatch(/16 MiB|exceeds/i);
    }
    const bkp50kMs = performance.now() - t0Bkp50k;

    console.info(
      JSON.stringify({
        probe: 'WP03_E9_SCALE_METRICS',
        scale10k: {
          matchMs: Math.round(match10kMs),
          plan250Ms: Math.round(plan10kMs),
          qualityMs: Math.round(qual10kMs),
          exportMs: Math.round(exp10kMs),
          backupMs: Math.round(bkp10kMs),
          backupBytes: bkp10kBytes,
        },
        scale50k: {
          matchMs: Math.round(match50kMs),
          plan250Ms: Math.round(plan50kMs),
          qualityMs: Math.round(qual50kMs),
          exportMs: Math.round(exp50kMs),
          backupMs: Math.round(bkp50kMs),
          backupBytes: bkp50kBytes,
          exceeded16MiBFailClosed: bkp50kExceeded16MiB,
        },
      })
    );

    // Also verify parseBackupFileText rejects > 16 MiB oversized text fail-closed
    const oversizedText = 'x'.repeat(MAX_BACKUP_FILE_BYTES + 128);
    await expect(parseBackupFileText(oversizedText)).rejects.toThrow(/16 MiB|exceeds/i);
  }, 30000);
});
