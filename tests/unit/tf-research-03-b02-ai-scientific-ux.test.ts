import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatSanitizedStageDiagnostic } from '@/application/ai-providers';
import {
  computeAiReviewCoverageSummary,
  retrieveRelevantLexiconContextForGroupsWithSummary,
} from '@/application/discover-ai-review';
import { discoverMissingFieldTasks, selectEnrichmentTargets } from '@/application/enrichment-tasks';
import { analyzeTextInBoundedBlocks } from '@/application/extraction-chunked';
import { searchPhrasebank } from '@/application/phrasebank-discovery';
import {
  buildSavedLexiconAiReviewPacketPlan,
  projectSavedLexiconReviewTargets,
} from '@/application/saved-lexicon-review';
import { verifyProtectedScientificNotation } from '@/application/shared-terminology-review';
import { reconcileStagingCollection } from '@/application/staging-reconciliation';
import { runBilingualConsistencyQaCheck } from '@/application/writing-qa-bilingual';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { selectBoundedCanonicalExpressions } from '@/application/writing-qa-terminology';
import { computeConservativeDuplicateKey } from '@/domain/duplicate-policy';
import { CANDIDATE_GRAMMAR_VERSION, MATCH_BOUNDARY_POLICY } from '@/domain/extraction';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import { createEmptySnapshot, type Concept, type Expression, type LibrarySnapshot } from '@/domain/schema';
import {
  appendMappedSourceToCollection,
  createEmptyStagingCollection,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
} from '@/domain/staging-collections';
import { parseQaAuditRequest } from '@/domain/writing-qa';
import { invokeApprovedProviderJsonPrompt } from '@/server/ai-provider-transport';
import { SIWC_AUTH_ATTEMPT_TTL_MS } from '@/server/siwc/siwc-core';
import {
  findSiwcSession,
  getOrCreateSiwcSession,
  pruneExpiredPendingAuthorization,
  SIWC_SESSION_COOKIE_NAME,
} from '@/server/siwc/siwc-session-store';
import {
  conceptFixture,
  expressionFixture,
  provenanceFixture,
} from '../fixtures/canonical-v2';

const TS = '2026-12-08T12:00:00.000Z';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TF-HARDEN-01 Block B02 — AI, Scientific, Bilingual & UX Qualification Suite', () => {
  it('SYN-F09: auto-expires abandoned pendingAuthorization attempts after SIWC_AUTH_ATTEMPT_TTL_MS and increments authorizationAttemptGeneration', () => {
    const req1 = new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/status');
    const { session } = getOrCreateSiwcSession(req1);
    const t0 = Date.now();
    session.pendingAuthorization = {
      state: 'state-abandoned-1',
      nonce: 'nonce-1',
      codeVerifier: 'verifier-abandoned-1',
      redirectUri: 'http://127.0.0.1:1455/auth/callback',
      accountRef: 'acct-1',
      clientId: 'client-1',
      isRegistration: false,
      createdAtMs: t0,
    };
    session.authorizationAttemptGeneration = 1;
    session.exchangeInFlight = false;

    // Before TTL expires, pendingAuthorization remains active
    expect(
      pruneExpiredPendingAuthorization(session, t0 + SIWC_AUTH_ATTEMPT_TTL_MS - 1),
    ).toBe(false);
    expect(session.pendingAuthorization?.state).toBe('state-abandoned-1');

    // Once TTL expires, pruneExpiredPendingAuthorization clears pendingAuthorization and increments generation
    expect(
      pruneExpiredPendingAuthorization(session, t0 + SIWC_AUTH_ATTEMPT_TTL_MS + 1),
    ).toBe(true);
    expect(session.pendingAuthorization).toBeNull();
    expect(session.authorizationAttemptGeneration).toBe(2);

    // Also verify findSiwcSession auto-prunes expired pendingAuthorization on lookup
    session.pendingAuthorization = {
      state: 'state-abandoned-2',
      nonce: 'nonce-2',
      codeVerifier: 'verifier-abandoned-2',
      redirectUri: 'http://127.0.0.1:1455/auth/callback',
      accountRef: 'acct-1',
      clientId: 'client-1',
      isRegistration: false,
      createdAtMs: t0 - SIWC_AUTH_ATTEMPT_TTL_MS - 500,
    };
    const reqWithCookie = new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/status', {
      headers: { cookie: `${SIWC_SESSION_COOKIE_NAME}=${session.id}` },
    });
    const lookedUp = findSiwcSession(reqWithCookie);
    expect(lookedUp?.pendingAuthorization).toBeNull();
    expect(lookedUp?.authorizationAttemptGeneration).toBe(3);
  });

  it('SYN-F10: computeAiReviewCoverageSummary keeps failedCount and unknownCount strictly separate without double-counting', () => {
    const summary = computeAiReviewCoverageSummary({
      totalEligibleGroups: 4,
      packets: [
        {
          packetIndex: 0,
          totalPackets: 4,
          groupCount: 1,
          byteLength: 500,
          status: 'completed',
          packet: {} as never,
        },
        {
          packetIndex: 1,
          totalPackets: 4,
          groupCount: 1,
          byteLength: 500,
          status: 'failed',
          packet: {} as never,
        },
        {
          packetIndex: 2,
          totalPackets: 4,
          groupCount: 1,
          byteLength: 500,
          status: 'unknown',
          packet: {} as never,
        },
        {
          packetIndex: 3,
          totalPackets: 4,
          groupCount: 1,
          byteLength: 500,
          status: 'pending',
          packet: {} as never,
        },
      ],
    });

    expect(summary.totalEligibleGroups).toBe(4);
    expect(summary.reviewedCount).toBe(1);
    expect(summary.failedCount).toBe(1);
    expect(summary.unknownCount).toBe(1);
    expect(summary.pendingCount).toBe(1);
    expect(
      summary.reviewedCount +
        summary.failedCount +
        (summary.unknownCount ?? 0) +
        summary.pendingCount +
        summary.runningCount +
        summary.excludedOrCancelledCount,
    ).toBe(summary.totalEligibleGroups);
  });

  it('SYN-F11: invokeApprovedProviderJsonPrompt fails closed on Gemini MAX_TOKENS/SAFETY, OpenAI incomplete status, and Anthropic max_tokens before salvaging truncated JSON', async () => {
    // 1. Gemini MAX_TOKENS truncation
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'MAX_TOKENS',
              content: {
                parts: [{ text: '{"groupRecommendations":[{"groupKey":"g1"}]' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const geminiRes = await invokeApprovedProviderJsonPrompt({
      provider: 'gemini',
      modelId: 'gemini-2.5-flash',
      prompt: 'Return JSON',
      credential: { bearerOrKey: 'synth-valid-gemini-key-123456', authKind: 'server-api-key' },
    });
    expect(geminiRes.ok).toBe(false);
    if (!geminiRes.ok) {
      expect(geminiRes.errorCode).toBe('PROVIDER_OUTPUT_TRUNCATED');
    }

    // 2. Gemini SAFETY block
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: 'SAFETY',
              content: { parts: [] },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const geminiSafetyRes = await invokeApprovedProviderJsonPrompt({
      provider: 'gemini',
      modelId: 'gemini-2.5-flash',
      prompt: 'Return JSON',
      credential: { bearerOrKey: 'synth-valid-gemini-key-123456', authKind: 'server-api-key' },
    });
    expect(geminiSafetyRes.ok).toBe(false);
    if (!geminiSafetyRes.ok) {
      expect(geminiSafetyRes.errorCode).toBe('PROVIDER_CONTENT_FILTERED');
    }

    // 3. OpenAI Responses API incomplete status
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
          output_text: '{"groupRecommendations":[{"groupKey":"g1"}]',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const openaiRes = await invokeApprovedProviderJsonPrompt({
      provider: 'chatgpt-siwc',
      modelId: 'gpt-4o-mini',
      prompt: 'Return JSON',
      credential: { bearerOrKey: 'synth-valid-openai-key-123456', authKind: 'server-api-key' },
    });
    expect(openaiRes.ok).toBe(false);
    if (!openaiRes.ok) {
      expect(openaiRes.errorCode).toBe('PROVIDER_OUTPUT_TRUNCATED');
    }

    // 4. Anthropic max_tokens truncation
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          stop_reason: 'max_tokens',
          content: [{ type: 'text', text: '{"groupRecommendations":[{"groupKey":"g1"}]' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const anthropicRes = await invokeApprovedProviderJsonPrompt({
      provider: 'claude',
      modelId: 'claude-3-5-sonnet-latest',
      prompt: 'Return JSON',
      credential: { bearerOrKey: 'synth-valid-anthropic-key-123456', authKind: 'server-api-key' },
    });
    expect(anthropicRes.ok).toBe(false);
    if (!anthropicRes.ok) {
      expect(anthropicRes.errorCode).toBe('PROVIDER_OUTPUT_TRUNCATED');
    }
  });

  it('SYN-F15 & AG F-401: buildSavedLexiconAiReviewPacketPlan rejects single oversized target > 256 KiB before consent and formatSanitizedStageDiagnostic formats stage metadata cleanly', async () => {
    const base = createEmptySnapshot();
    const snapshot: LibrarySnapshot = {
      ...base,
      libraryRevision: 2,
      concepts: [conceptFixture('c-oversized', { revision: 1, createdAt: TS })],
      expressions: [
        expressionFixture('e-oversized', 'c-oversized', 'oversized concept term', {
          revision: 1,
          createdAt: TS,
        }),
      ],
      provenance: [provenanceFixture('p-oversized', 'e-oversized', { createdAt: TS })],
    };

    const targets = await projectSavedLexiconReviewTargets(snapshot);
    const oversizedTargets = targets.map((t) => ({
      ...t,
      displaySurface: 'X'.repeat(280_000),
    }));

    await expect(
      buildSavedLexiconAiReviewPacketPlan({
        targets: oversizedTargets,
        snapshot,
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
      }),
    ).rejects.toThrow(/256 KiB.*outbound packet limit/i);

    const formattedDiag = formatSanitizedStageDiagnostic({
      stage: 'provider-invocation',
      outcomeClassification: 'rejected-by-provider',
      durationMs: 142,
      requestByteLength: 1024,
      responseByteLength: 512,
      httpStatus: 429,
      errorCode: 'RATE_LIMITED',
    });
    expect(formattedDiag).toContain('stage=provider-invocation');
    expect(formattedDiag).toContain('http=429');
    expect(formattedDiag).toContain('code=RATE_LIMITED');
  });

  it('SYN-F12: discoverMissingFieldTasks and selectEnrichmentTargets ignore archived/superseded/rejected expressions so active concepts with only archived TR still report missing-tr', () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 3,
      concepts: [
        conceptFixture('c-active-with-archived-tr', { revision: 1, createdAt: TS }),
        conceptFixture('c-archived-concept', {
          revision: 1,
          lifecycleStatus: 'archived',
          createdAt: TS,
        }),
      ],
      expressions: [
        expressionFixture('e-active-en', 'c-active-with-archived-tr', 'periodontal pocket', {
          revision: 1,
          lifecycleStatus: 'active',
          createdAt: TS,
        }),
        expressionFixture('e-archived-tr', 'c-active-with-archived-tr', 'eski periodontal cep', {
          revision: 1,
          language: { kind: 'language', tag: 'tr' },
          lifecycleStatus: 'archived',
          createdAt: TS,
        }),
        expressionFixture('e-on-archived-concept', 'c-archived-concept', 'retired concept term', {
          revision: 1,
          lifecycleStatus: 'archived',
          createdAt: TS,
        }),
      ],
      provenance: [
        provenanceFixture('p-1', 'e-active-en', { createdAt: TS }),
        provenanceFixture('p-2', 'e-archived-tr', { createdAt: TS }),
        provenanceFixture('p-3', 'e-on-archived-concept', { createdAt: TS }),
      ],
    };

    const tasks = discoverMissingFieldTasks(snapshot, { taskKind: 'missing-tr' });
    expect(tasks.items.map((i) => i.conceptId)).toEqual(['c-active-with-archived-tr']);
    expect(tasks.items[0].missingLanguages).toContain('tr');
    expect(tasks.items[0].expressions.map((e) => e.id)).toEqual(['e-active-en']);

    const selected = selectEnrichmentTargets(
      snapshot,
      [{ conceptId: 'c-active-with-archived-tr', expectedConceptRevision: 1 }],
      'missing-tr',
    );
    expect(selected.targets).toHaveLength(1);
    expect(selected.targets[0].expressions.map((e) => e.id)).toEqual(['e-active-en']);

    expect(() =>
      selectEnrichmentTargets(
        snapshot,
        [{ conceptId: 'c-archived-concept', expectedConceptRevision: 1 }],
        'missing-tr',
      ),
    ).toThrow(/missing/i);
  });

  it('SYN-F13: verifyProtectedScientificNotation rejects partial Greek character loss and oxidation/charge mutations', () => {
    const partialGreek = verifyProtectedScientificNotation({
      originalSurface: 'TNF-α and IL-1β',
      proposedSurface: 'TNF-a and IL-1β',
      languageTag: 'en',
    });
    expect(partialGreek.isProtected).toBe(true);
    expect(partialGreek.hasViolation).toBe(true);
    expect(partialGreek.reason).toMatch(/Greek/i);

    const chargeValenceChange = verifyProtectedScientificNotation({
      originalSurface: 'Ca2+ channel',
      proposedSurface: 'Ca3+ channel',
      languageTag: 'en',
    });
    expect(chargeValenceChange.isProtected).toBe(true);
    expect(chargeValenceChange.hasViolation).toBe(true);
    expect(chargeValenceChange.reason).toMatch(/charge/i);

    const chargeDroppedDigit = verifyProtectedScientificNotation({
      originalSurface: 'Ca2+',
      proposedSurface: 'Ca+',
      languageTag: 'en',
    });
    expect(chargeDroppedDigit.isProtected).toBe(true);
    expect(chargeDroppedDigit.hasViolation).toBe(true);

    const superscriptAltered = verifyProtectedScientificNotation({
      originalSurface: 'Ca²⁺',
      proposedSurface: 'Ca2+',
      languageTag: 'en',
    });
    expect(superscriptAltered.isProtected).toBe(true);
    expect(superscriptAltered.hasViolation).toBe(true);
  });

  it('AG F-301: Turkish dotted/dotless I advisory case folding matches composed İ, decomposed I+U+0307, and lowercase i across duplicate policy, Phrasebank, and Staging reconciliation', async () => {
    const kComposed = computeConservativeDuplicateKey('İstatistiksel analiz', {
      kind: 'language',
      tag: 'tr',
    });
    const kDecomposed = computeConservativeDuplicateKey('I\u0307statistiksel analiz', {
      kind: 'language',
      tag: 'tr',
    });
    const kLower = computeConservativeDuplicateKey('istatistiksel analiz', {
      kind: 'language',
      tag: 'tr',
    });
    expect(kComposed.kind).toBe('tr-case-fold');
    expect(kDecomposed.kind).toBe('tr-case-fold');
    expect(kComposed.canonicalKey).toBe('istatistiksel analiz');
    expect(kDecomposed.canonicalKey).toBe('istatistiksel analiz');
    expect(kLower.canonicalKey).toBe('istatistiksel analiz');

    const kDotlessUpper = computeConservativeDuplicateKey('Işık mikroskobu', {
      kind: 'language',
      tag: 'tr',
    });
    const kDotlessLower = computeConservativeDuplicateKey('ışık mikroskobu', {
      kind: 'language',
      tag: 'tr',
    });
    expect(kDotlessUpper.canonicalKey).toBe('ışık mikroskobu');
    expect(kDotlessLower.canonicalKey).toBe('ışık mikroskobu');

    // Phrasebank advisory folded search
    const basePb = createEmptyPhraseEditorialWorkspace();
    const pbSnapshot: typeof basePb = {
      ...basePb,
      phrases: [
        {
          id: 'phr-tr-dot',
          kind: 'phrase',
          section: 'results',
          rhetoricalFunction: 'results-finding',
          register: 'formal-academic',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'user-authored',
          revision: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      variants: [
        {
          id: 'var-tr-dot',
          phraseId: 'phr-tr-dot',
          text: 'İstatistiksel anlamlılık sınırı p < 0,05 olarak belirlendi (Işık mikroskobu).',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          revision: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    };

    const hitDecomposed = searchPhrasebank(pbSnapshot, {
      query: 'I\u0307statistiksel',
      advisoryFoldedSearch: true,
    });
    expect(hitDecomposed.items.some((e) => e.phrase.id === 'phr-tr-dot')).toBe(true);

    const hitLower = searchPhrasebank(pbSnapshot, {
      query: 'istatistiksel',
      advisoryFoldedSearch: true,
    });
    expect(hitLower.items.some((e) => e.phrase.id === 'phr-tr-dot')).toBe(true);

    const hitDotless = searchPhrasebank(pbSnapshot, {
      query: 'ışık mikroskobu',
      advisoryFoldedSearch: true,
    });
    expect(hitDotless.items.some((e) => e.phrase.id === 'phr-tr-dot')).toBe(true);

    // Staging reconciliation matches decomposed I\u0307 against canonical composed İ
    const lexSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [conceptFixture('c-tr-stat', { createdAt: TS })],
      expressions: [
        expressionFixture('e-tr-stat', 'c-tr-stat', 'İstatistiksel analiz', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
      ],
      provenance: [provenanceFixture('p-tr-stat', 'e-tr-stat', { createdAt: TS })],
    };
    const stageReport = await stageBoundedGeneralSyntheticDelimitedInput(
      'tr_term,en_term\nI\u0307statistiksel analiz,statistical analysis',
      {
        delimiter: ',',
        sourceName: 'tr.csv',
        allowGeneralSyntheticQualification: true,
      },
    );
    const emptyCol = await createEmptyStagingCollection({
      collectionId: 'col-tr',
      name: 'TR Dotted I Test',
      nowIso: TS,
    });
    const mapping = inferDefaultCollectionColumnMapping(stageReport.stage.headers);
    const mapped = await mapDelimitedStageToCollectionRows({
      collectionId: emptyCol.collectionId,
      rawStage: stageReport.stage,
      mapping,
      intakeMode: stageReport.mode,
      sourceId: 'src-tr',
      nowIso: TS,
    });
    const appendedCol = await appendMappedSourceToCollection({
      collection: emptyCol,
      sourceReceipt: mapped.sourceReceipt,
      incomingRows: mapped.rows,
      nowIso: TS,
    });
    const recon = reconcileStagingCollection({
      collection: appendedCol,
      snapshot: lexSnapshot,
    });
    expect(recon.orderedResults[0].canonicalMatches.map((m) => m.conceptId)).toContain('c-tr-stat');
  });

  it('SYN-F14, SYN-F20, SYN-F22 & AG F-101: concept-coherent QA expression cap, symmetric bilingual scope exclusion, locale-independent lexicon context ordering, updated limitation disclosure, and canonical chunked algorithmVersion', async () => {
    // 1. Concept-coherent selection never slices a 2-expression concept partially at the 1,000-expression cap
    const concepts: Concept[] = [];
    const expressions: Expression[] = [];
    for (let i = 1; i <= 333; i += 1) {
      const cid = `c-trio-${String(i).padStart(4, '0')}`;
      concepts.push(conceptFixture(cid, { createdAt: TS }));
      expressions.push(
        expressionFixture(`e-${cid}-1`, cid, `term en ${i}`, { createdAt: TS }),
        expressionFixture(`e-${cid}-2`, cid, `term tr ${i}`, {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
        expressionFixture(`e-${cid}-3`, cid, `T${i}`, { role: 'abbreviation', createdAt: TS }),
      );
    }
    concepts.push(conceptFixture('c-trio-0334', { createdAt: TS }));
    expressions.push(
      expressionFixture('e-c-trio-0334-en', 'c-trio-0334', 'split candidate en', { createdAt: TS }),
      expressionFixture('e-c-trio-0334-tr', 'c-trio-0334', 'bölünme adayı tr', {
        language: { kind: 'language', tag: 'tr' },
        createdAt: TS,
      }),
    );

    const capSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts,
      expressions,
    };
    const selectedScope = selectBoundedCanonicalExpressions(capSnapshot, null);
    expect(selectedScope.selected.length).toBe(999);
    expect(selectedScope.selected.some((e) => e.conceptId === 'c-trio-0334')).toBe(false);

    // 2. Symmetric bilingual scope exclusion on target-only side emits bilingual-cannot-assess instead of false bilingual-target-only-term
    const biSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [conceptFixture('c-bi-sym', { createdAt: TS })],
      expressions: [
        expressionFixture('e-bi-en', 'c-bi-sym', 'alveolar bone', { createdAt: TS }),
        expressionFixture('e-bi-tr', 'c-bi-sym', 'alveoler kemik', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
      ],
    };
    const biOut = await runBilingualConsistencyQaCheck({
      snapshot: biSnapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      selectedExpressionIds: ['e-bi-tr'],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      maxFindings: 50,
      segments: [
        {
          id: 'seg-1',
          section: 'methods',
          sourceText: 'The alveolar bone was examined.',
          targetText: 'Defekte alveoler kemik incelendi.',
        },
      ],
    });
    expect(biOut.findings.some((f) => f.kind === 'bilingual-target-only-term')).toBe(false);
    expect(
      biOut.findings.some(
        (f) => f.kind === 'bilingual-cannot-assess' && f.side === 'target',
      ),
    ).toBe(true);

    // 3. Writing QA audit limitation disclosure reflects opt-in bounded Turkish suffix advisories
    const qaReq = parseQaAuditRequest({
      schemaVersion: 1,
      mode: 'single-document',
      format: 'txt',
      declaredSection: 'methods',
      sourceLanguage: 'en',
      targetLanguage: null,
      singleText: 'The alveolar bone was examined.',
      pairedSegments: [],
      enabledChecks: ['terminology-occurrences'],
      selectedExpressionIds: null,
      maxFindings: 50,
      libraryRevision: 1,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
    });
    const qaAudit = await runScientificWritingQaAudit({
      request: qaReq,
      snapshot: biSnapshot,
      policy: null,
    });
    expect(
      qaAudit.limitations.some((l) => /opt-in bounded suffix advisories/i.test(l)),
    ).toBe(true);

    // 4. SYN-F20: retrieveRelevantLexiconContextForGroupsWithSummary uses compareCodeUnits for tie-breaking
    const tieSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [
        conceptFixture('c-tie-1', { createdAt: TS }),
        conceptFixture('c-tie-2', { createdAt: TS }),
      ],
      expressions: [
        expressionFixture('e-tie-1', 'c-tie-1', 'İmplant yüzeyi', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
        expressionFixture('e-tie-2', 'c-tie-2', 'Zirkonya kron', {
          language: { kind: 'language', tag: 'tr' },
          createdAt: TS,
        }),
      ],
    };
    const retrieved = retrieveRelevantLexiconContextForGroupsWithSummary({
      snapshot: tieSnapshot,
      groups: [],
      maxConcepts: 10,
    });
    expect(retrieved.concepts.map((c) => c.conceptId)).toEqual(['c-tie-2', 'c-tie-1']);

    // 5. AG F-101: analyzeTextInBoundedBlocks uses canonical algorithmVersion constants
    const mockNlp = {
      analyze: async () => [],
    };
    const mockMatcher = {
      match: async () => [],
    };
    const chunked = await analyzeTextInBoundedBlocks(
      'Synthetic periodontal ligament sample.',
      biSnapshot,
      mockNlp,
      mockMatcher,
    );
    expect(chunked.run.algorithmVersion).toBe(`${CANDIDATE_GRAMMAR_VERSION}+${MATCH_BOUNDARY_POLICY}`);
  });

  it('SYN-F16, SYN-F18, SYN-F19, AG F-501, AG F-701, AG F-702: verifies skip-to-main link, unsaved guards, settings deep-link query handling, and 9-route README', () => {
    const appHeaderSrc = readFileSync(resolve(process.cwd(), 'src/components/AppHeader.tsx'), 'utf8');
    expect(appHeaderSrc).toContain('data-testid="skip-to-main-link"');
    expect(appHeaderSrc).toContain('#main-workspace');

    const settingsSrc = readFileSync(resolve(process.cwd(), 'src/features/settings/SettingsWorkspace.tsx'), 'utf8');
    expect(settingsSrc).toContain("params.get('openSettings') === 'ai-connections'");
    expect(settingsSrc).toContain("setSection('ai-connection-settings')");

    const enrichSrc = readFileSync(resolve(process.cwd(), 'src/features/enrichment/EnrichmentWorkspace.tsx'), 'utf8');
    expect(enrichSrc).toContain("id: 'enrichment-workspace'");

    const turkishSrc = readFileSync(resolve(process.cwd(), 'src/features/turkish/TurkishWorkspace.tsx'), 'utf8');
    expect(turkishSrc).toContain("id: 'turkish-workspace'");

    const stagingSrc = readFileSync(resolve(process.cwd(), 'src/features/exchange/StagingCollectionsWorkspace.tsx'), 'utf8');
    expect(stagingSrc).toContain("id: 'staging-collections-workspace'");

    const readmeSrc = readFileSync(resolve(process.cwd(), 'README.md'), 'utf8');
    expect(readmeSrc).toContain('nine routes');
    expect(readmeSrc).toContain('/settings');
  });
});
