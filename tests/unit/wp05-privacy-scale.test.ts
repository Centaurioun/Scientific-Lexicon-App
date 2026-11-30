import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectEditorialRuleConflicts } from '@/application/editorial-profiles';
import { extractBoundedLocalNgramCandidates, searchPhrasebank } from '@/application/phrasebank-discovery';
import { exportPhrasebankPresentation } from '@/application/phrasebank-export';
import { createBackup, parseBackupFileText, serializeBackupFile } from '@/domain/backup';
import {
  parsePhraseEditorialWorkspaceSnapshot,
  PHRASEBANK_LIMITS,
  PHRASEBANK_SCHEMA_VERSION,
  type EditorialProfileRecord,
  type EditorialRuleRecord,
  type PhraseRecord,
  type PhraseVariantRecord,
} from '@/domain/phrasebank';
import {
  parseAndVerifyPhraseEditorialPortableBytes,
  serializePhraseEditorialPortableWorkspace,
} from '@/domain/phrasebank-portable';
import { createEmptySnapshot } from '@/domain/schema';
import { SYNTHETIC_IMRAD_DEMO_TEXT } from '@/domain/synthetic-phrasebank-sample';
import {
  PhrasebankSessionController,
  type PortableFileLike,
} from '@/features/phrasebank/phrasebank-controller';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WP05 P8 — Privacy, controller race hardening, failure drills & bounded scale', () => {
  it('hardens pre-dispatch cancellation, unmount, clear-session, and pre-read 2 MiB guard', async () => {
    const controller = new PhrasebankSessionController();
    expect(controller.getState().workspace.workspaceRevision).toBe(0);
    expect(controller.getState().workspace.phrases).toHaveLength(0);

    // 1. Proposal followed by cancel never mutates workspace
    const prop1 = await controller.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'introduction-gap',
      section: 'introduction',
      register: 'formal-academic',
      equivalenceKind: 'unpaired',
      firstVariantText: 'Pending phrase that will be canceled.',
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(prop1).not.toBeNull();
    expect(controller.getState().workspace.workspaceRevision).toBe(0);

    controller.cancelProposal();
    expect(controller.getState().pendingProposal).toBeNull();
    const abortedAfterCancel = await controller.approveAndApplyProposal();
    expect(abortedAfterCancel.status).toBe('aborted');
    expect(controller.getState().workspace.workspaceRevision).toBe(0);

    // 2. Unmount during apply prevents state commit
    const prop2 = await controller.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'methods-analysis',
      section: 'methods',
      register: 'technical-methods',
      equivalenceKind: 'unpaired',
      firstVariantText: 'Phrase aborted by unmount mid-flight.',
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(prop2).not.toBeNull();
    const applyPromise = controller.approveAndApplyProposal();
    controller.unmount();
    const unmountResult = await applyPromise;
    expect(unmountResult.status).toBe('aborted');
    expect(controller.getState().workspace.workspaceRevision).toBe(0);

    // 3. Pre-read > 2 MiB guard rejects BEFORE arrayBuffer() is ever invoked
    controller.remount();
    const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(8));
    const hugeFile: PortableFileLike = {
      name: 'oversized-phrasebank.json',
      size: PHRASEBANK_LIMITS.maxPortableBytes + 1,
      arrayBuffer: arrayBufferSpy,
    };
    const hugeOk = await controller.stagePortableFileUpload(hugeFile);
    expect(hugeOk).toBe(false);
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(controller.getState().error).toMatch(/2 MiB/i);

    // 4. Late-resolving portable upload after clearSession() is discarded cleanly
    const tempCtrl = new PhrasebankSessionController();
    tempCtrl.loadSyntheticSample();
    const saved = await tempCtrl.buildPortableSave();
    expect(saved).not.toBeNull();
    const savedBytes = new TextEncoder().encode(saved!.jsonText);

    let resolveUpload!: (buf: ArrayBuffer) => void;
    const pausedFile: PortableFileLike = {
      name: saved!.filename,
      size: savedBytes.byteLength,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveUpload = resolve;
        }),
    };

    const uploadPromise = controller.stagePortableFileUpload(pausedFile);
    controller.clearSession();
    resolveUpload(savedBytes.buffer.slice(savedBytes.byteOffset, savedBytes.byteOffset + savedBytes.byteLength));
    const stagedOk = await uploadPromise;
    expect(stagedOk).toBe(false);
    expect(controller.getState().stagedPortable).toBeNull();
  });

  it('enforces zero network calls and complete canonical LibrarySnapshot / backup isolation', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Unexpected network request during WP05 privacy drill');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const sentinel = 'SENTINEL_WP05_PRIVACY_PROBE_991';
    const controller = new PhrasebankSessionController();
    controller.loadSyntheticSample();

    const proposal = await controller.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'discussion-limitation',
      section: 'discussion',
      register: 'formal-academic',
      equivalenceKind: 'unpaired',
      firstVariantText: `Synthetic study note ${sentinel} remains local.`,
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(proposal).not.toBeNull();
    const applyRes = await controller.approveAndApplyProposal();
    expect(applyRes.status).toBe('applied');

    const hits = searchPhrasebank(controller.getState().workspace, { query: sentinel });
    expect(hits.totalMatches).toBe(1);

    const ngramRes = extractBoundedLocalNgramCandidates(`${SYNTHETIC_IMRAD_DEMO_TEXT}\n${sentinel} local test.`);
    expect(ngramRes.candidates.length).toBeGreaterThan(0);

    const csvRes = exportPhrasebankPresentation(controller.getState().workspace, 'csv');
    expect(csvRes.content).toContain(sentinel);
    expect(csvRes.lossReport.notRecoverableBackup).toBe(true);

    const portable = await serializePhraseEditorialPortableWorkspace(controller.getState().workspace);
    expect(portable.jsonText).toContain(sentinel);

    // Canonical backup remains completely separate and rejects portable phrasebank files
    const canonicalEmpty = createEmptySnapshot();
    const canonicalBackupEnvelope = await createBackup(canonicalEmpty);
    const canonicalBackupJson = serializeBackupFile(canonicalBackupEnvelope);
    expect(canonicalBackupJson).not.toContain(sentinel);
    await expect(parseBackupFileText(portable.jsonText)).rejects.toThrow();

    // Phrasebank portable opener rejects canonical backup files fail-closed
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(canonicalBackupJson)),
    ).rejects.toThrow(/Canonical LibrarySnapshot backup/i);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fails closed on tampered portable files, prototype keys, depth > 16, malformed UTF-8, and non-empty reopen without confirmation', async () => {
    const controller = new PhrasebankSessionController();
    controller.loadSyntheticSample();
    const saved = await controller.buildPortableSave();
    expect(saved).not.toBeNull();

    // Malformed UTF-8
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new Uint8Array([0xff, 0xfe, 0xfd])),
    ).rejects.toThrow(/UTF-8/i);

    // Prototype pollution key
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(
        new TextEncoder().encode('{"__proto__":{"polluted":true},"format":"termforge-phrase-editorial-workspace"}'),
      ),
    ).rejects.toThrow(/forbidden prototype/i);

    // Depth > 16
    const deep = '{"a":'.repeat(18) + '1' + '}'.repeat(18);
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(deep)),
    ).rejects.toThrow(/depth/i);

    // Non-empty reopen rejected without discard confirm or consent
    const bytes = new TextEncoder().encode(saved!.jsonText);
    const validFile: PortableFileLike = {
      name: saved!.filename,
      size: bytes.byteLength,
      arrayBuffer: async () =>
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
    const staged = await controller.stagePortableFileUpload(validFile);
    expect(staged).toBe(true);

    expect(
      controller.confirmOpenPortableWorkspace({
        syntheticConsentChecked: false,
        confirmDiscardNonEmpty: true,
      }),
    ).toBe(false);
    expect(
      controller.confirmOpenPortableWorkspace({
        syntheticConsentChecked: true,
        confirmDiscardNonEmpty: false,
      }),
    ).toBe(false);
    expect(
      controller.confirmOpenPortableWorkspace({
        syntheticConsentChecked: true,
        confirmDiscardNonEmpty: true,
      }),
    ).toBe(true);
  });

  it('validates bounded-scale behavior at allowed caps and fails closed above caps', async () => {
    const ts = '2026-11-30T12:00:00.000Z';

    // 1. Validate exact hard caps (1000 phrases, 3000 variants, 250 rules, 20 profiles)
    const maxPhrases: PhraseRecord[] = [];
    const maxVariants: PhraseVariantRecord[] = [];
    for (let i = 0; i < PHRASEBANK_LIMITS.maxPhrases; i += 1) {
      const pid = `cap-p-${i}`;
      maxPhrases.push({
        id: pid,
        revision: 0,
        kind: i % 2 === 0 ? 'phrase' : 'collocation',
        rhetoricalFunction: 'methods-analysis',
        section: 'methods',
        register: 'formal-academic',
        equivalenceKind: 'unpaired',
        relatedCanonicalConceptIds: [],
        archived: false,
        sourceMarker: 'synthetic-sample',
        createdAt: ts,
        updatedAt: ts,
      });
      for (let v = 0; v < 3; v += 1) {
        maxVariants.push({
          id: `cap-v-${i}-${v}`,
          phraseId: pid,
          revision: 0,
          text: `Synthetic scale phrase ${i} form ${v}`,
          language: v === 2 ? { kind: 'language', tag: 'tr' } : { kind: 'language', tag: 'en' },
          role: v === 0 ? 'preferred' : 'alternative',
          createdAt: ts,
          updatedAt: ts,
        });
      }
    }

    const maxRules: EditorialRuleRecord[] = [];
    for (let r = 0; r < PHRASEBANK_LIMITS.maxRules; r += 1) {
      maxRules.push({
        id: `cap-r-${r}`,
        revision: 0,
        kind: r % 2 === 0 ? 'preferred-form' : 'avoid-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'methods',
        literalTarget: `term-${r}`,
        ...(r % 2 === 0 ? { preferredReplacement: `pref-${r}` } : {}),
        rationale: 'Scale drill rule',
        caseSensitive: true,
        active: true,
        advisoryOnly: true,
        createdAt: ts,
        updatedAt: ts,
      });
    }

    const maxProfiles: EditorialProfileRecord[] = [];
    for (let p = 0; p < PHRASEBANK_LIMITS.maxProfiles; p += 1) {
      maxProfiles.push({
        id: `cap-prof-${p}`,
        revision: 0,
        name: `Profile ${p}`,
        locale: 'en-US',
        description: 'Scale profile',
        ruleIds: [maxRules[p].id],
        active: true,
        createdAt: ts,
        updatedAt: ts,
      });
    }

    const t0 = performance.now();
    const maxWs = parsePhraseEditorialWorkspaceSnapshot({
      schemaVersion: PHRASEBANK_SCHEMA_VERSION,
      workspaceRevision: 10,
      phrases: maxPhrases,
      variants: maxVariants,
      rules: maxRules,
      profiles: maxProfiles,
      appliedBatchIds: [],
    });
    const searchRes = searchPhrasebank(maxWs, { query: 'phrase 777' });
    const conflicts = detectEditorialRuleConflicts(maxWs.rules);
    const csvExport = exportPhrasebankPresentation(maxWs, 'csv');
    const elapsedMs = performance.now() - t0;

    expect(maxWs.phrases).toHaveLength(1000);
    expect(maxWs.variants).toHaveLength(3000);
    expect(maxWs.rules).toHaveLength(250);
    expect(maxWs.profiles).toHaveLength(20);
    expect(searchRes.totalMatches).toBe(1);
    expect(conflicts).toHaveLength(0);
    expect(csvExport.rowCount).toBe(3000);
    expect(elapsedMs).toBeLessThan(10_000);

    // Max-cap workspace exceeds 200,000-char portable envelope cap -> fails closed cleanly
    await expect(serializePhraseEditorialPortableWorkspace(maxWs)).rejects.toThrow(/exceeds maximum/i);

    // 1001 phrases fails closed at domain schema validation
    expect(() =>
      parsePhraseEditorialWorkspaceSnapshot({
        ...maxWs,
        phrases: [...maxWs.phrases, { ...maxPhrases[0], id: 'cap-p-overflow' }],
      }),
    ).toThrow();

    // 2. Bounded portable-safe scale (100 phrases / 200 variants / 40 rules / 5 profiles) serializes & verifies fast
    const portableWs = parsePhraseEditorialWorkspaceSnapshot({
      schemaVersion: PHRASEBANK_SCHEMA_VERSION,
      workspaceRevision: 2,
      phrases: maxPhrases.slice(0, 100),
      variants: maxVariants.filter(
        (v) =>
          Number(v.phraseId.split('-')[2]) < 100 &&
          (v.id.endsWith('-0') || v.id.endsWith('-1')),
      ),
      rules: maxRules.slice(0, 40),
      profiles: maxProfiles.slice(0, 5),
      appliedBatchIds: [],
    });
    const serialized = await serializePhraseEditorialPortableWorkspace(portableWs);
    expect(serialized.byteLength).toBeLessThanOrEqual(PHRASEBANK_LIMITS.maxPortableBytes);
    const verified = await parseAndVerifyPhraseEditorialPortableBytes(
      new TextEncoder().encode(serialized.jsonText),
    );
    expect(verified.snapshot.phrases).toHaveLength(100);
    expect(verified.snapshot.variants).toHaveLength(200);
  });
});
