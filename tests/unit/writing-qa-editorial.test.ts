import { describe, expect, it } from 'vitest';
import {
  loadWp06PolicyFromPortableBytes,
  loadWp06PolicyFromWorkspace,
  runEditorialAndPhraseQaCheck,
} from '@/application/writing-qa-editorial';
import { parseQaDocument } from '@/application/writing-qa-terminology';
import { parsePhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import { serializePhraseEditorialPortableWorkspace } from '@/domain/phrasebank-portable';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';

describe('WP06 Q3 — Editorial policy & phrasebank QA', () => {
  it('evaluates active literal rules with language/section scoping, excludes archived phrases and inactive rules, respects protected spans and Markdown code, and suppresses conflicting replacements', async () => {
    const base = buildSyntheticPhraseEditorialSample();
    // Clone & add an archived phrase + an inactive rule + a conflicting avoid-form rule on the same literal
    const modified = parsePhraseEditorialWorkspaceSnapshot({
      ...base,
      phrases: [
        ...base.phrases,
        {
          id: 'syn-phr-archived',
          revision: 0,
          kind: 'phrase',
          section: 'methods',
          rhetoricalFunction: 'methods-procedure',
          register: 'formal-academic',
          usageRestrictions: 'Archived synthetic phrase should never appear in QA.',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: true,
          sourceMarker: 'synthetic-sample',
          createdAt: base.phrases[0].createdAt,
          updatedAt: base.phrases[0].updatedAt,
        },
      ],
      variants: [
        ...base.variants,
        {
          id: 'syn-var-archived-pref',
          phraseId: 'syn-phr-archived',
          revision: 0,
          text: 'Archived synthetic template sentence that must be excluded.',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: base.variants[0].createdAt,
          updatedAt: base.variants[0].updatedAt,
        },
      ],
      rules: [
        ...base.rules,
        {
          id: 'syn-rule-inactive',
          revision: 0,
          kind: 'avoid-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'all',
          literalTarget: 'inactive trigger token',
          caseSensitive: true,
          active: false,
          advisoryOnly: true,
          rationale: 'Inactive rule must never fire.',
          createdAt: base.rules[0].createdAt,
          updatedAt: base.rules[0].updatedAt,
        },
        {
          id: 'syn-rule-conflict-avoid',
          revision: 0,
          kind: 'avoid-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'methods',
          literalTarget: 'utilize',
          caseSensitive: true,
          active: true,
          advisoryOnly: true,
          rationale: 'Conflicting avoid-form targeting the same literal as preferred-form.',
          createdAt: base.rules[0].createdAt,
          updatedAt: base.rules[0].updatedAt,
        },
        {
          id: 'syn-rule-methods-only',
          revision: 0,
          kind: 'preferred-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'methods',
          literalTarget: 'greyscale',
          preferredReplacement: 'grayscale',
          caseSensitive: true,
          active: true,
          advisoryOnly: true,
          rationale: 'Methods-scoped US spelling preference.',
          createdAt: base.rules[0].createdAt,
          updatedAt: base.rules[0].updatedAt,
        },
        {
          id: 'syn-rule-protected-overlap',
          revision: 0,
          kind: 'preferred-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'all',
          literalTarget: 'pericementum',
          preferredReplacement: 'periodontal ligament',
          caseSensitive: true,
          active: true,
          advisoryOnly: true,
          rationale: 'Should be suppressed from suggesting replacement on protected spans.',
          createdAt: base.rules[0].createdAt,
          updatedAt: base.rules[0].updatedAt,
        },
      ],
      profiles: base.profiles.map((p) =>
        p.id === 'syn-prof-en-us'
          ? {
              ...p,
              ruleIds: [
                ...p.ruleIds,
                'syn-rule-inactive',
                'syn-rule-conflict-avoid',
                'syn-rule-methods-only',
                'syn-rule-protected-overlap',
              ],
            }
          : p,
      ),
    });

    // Load via verified WP05 portable bytes to prove end-to-end WP05 reuse
    const serialized = await serializePhraseEditorialPortableWorkspace(modified);
    const bytes = new TextEncoder().encode(serialized.jsonText);
    const loadedPolicy = await loadWp06PolicyFromPortableBytes(bytes, 'syn-prof-en-us');

    expect(loadedPolicy.policyDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(loadedPolicy.excludedArchivedPhraseCount).toBe(1);
    expect(
      loadedPolicy.preferredVariants.some((v) => v.phraseId === 'syn-phr-archived'),
    ).toBe(false);

    const repeatedVariant = loadedPolicy.preferredVariants.find((v) => v.language === 'en')!;
    const text = [
      '# Methods',
      'We analyze greyscale assays and utilize inactive trigger token near pericementum.',
      'We also avoid very unique claims and prefer modelled -> modeled checks.',
      `${repeatedVariant.text} In addition, ${repeatedVariant.text}`,
      'Inline code `greyscale` and fenced code must be ignored:',
      '```txt',
      'greyscale utilize very unique',
      '```',
    ].join('\n');

    const parsedDocument = parseQaDocument(text, 'markdown');
    const pericementumStart = text.indexOf('pericementum');
    const protectedSpans = [
      {
        start: pericementumStart,
        end: pericementumStart + 'pericementum'.length,
        expressionIds: ['e-prot-1'],
      },
    ];

    const out = await runEditorialAndPhraseQaCheck({
      policy: loadedPolicy,
      text,
      parsedDocument,
      language: 'en',
      section: 'methods',
      side: 'single',
      segmentId: null,
      protectedSpans,
      enableEditorial: true,
      enablePhraseCheck: true,
      maxFindings: 5000,
    });

    // Exact UTF-16 slice parity for every finding
    for (const f of out.findings) {
      if (f.sourceSpan) {
        expect(text.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(f.sourceSpan.surface);
      }
    }

    // Inactive rule never fires
    expect(out.findings.some((f) => f.observedSurface === 'inactive trigger token')).toBe(false);

    // Methods-scoped rule fires once (inline code & fenced block excluded)
    const greyscaleFindings = out.findings.filter((f) => f.observedSurface === 'greyscale');
    expect(greyscaleFindings).toHaveLength(1);
    expect(greyscaleFindings[0].kind).toBe('editorial-preferred-form');
    expect(greyscaleFindings[0].suggestedForm).toBe('grayscale');

    // Protected span overlap NEVER carries suggestedForm
    const protFindings = out.findings.filter((f) => f.observedSurface === 'pericementum');
    expect(protFindings.length).toBeGreaterThan(0);
    for (const pf of protFindings) {
      expect(pf.protectedOverlap).toBe(true);
      expect(pf.suggestedForm).toBeNull();
    }

    // Conflicting rules on "utilize" emit editorial-conflict-suppressed with suggestedForm: null
    const utilizeFindings = out.findings.filter((f) => f.observedSurface === 'utilize');
    expect(utilizeFindings.some((f) => f.kind === 'editorial-conflict-suppressed')).toBe(true);
    for (const uf of utilizeFindings) {
      expect(uf.suggestedForm).toBeNull();
    }

    // Repeated phrasebank variant emits phrase-repetition-advisory
    expect(out.findings.some((f) => f.kind === 'phrase-repetition-advisory')).toBe(true);

    // Archived phrase never leaks into phraseReferences
    expect(out.phraseReferences.some((r) => r.phraseId === 'syn-phr-archived')).toBe(false);

    // When section is "unknown", ONLY scopeSection === 'all' rules apply (methods-only greyscale does NOT fire)
    const unknownSecOut = await runEditorialAndPhraseQaCheck({
      policy: loadedPolicy,
      text,
      parsedDocument,
      language: 'en',
      section: 'unknown',
      side: 'single',
      segmentId: null,
      protectedSpans,
      enableEditorial: true,
      enablePhraseCheck: false,
      maxFindings: 5000,
    });
    expect(unknownSecOut.findings.some((f) => f.observedSurface === 'greyscale')).toBe(false);

    // When language is "undetermined", language-scoped English rules do NOT infer language
    const undetOut = await runEditorialAndPhraseQaCheck({
      policy: await loadWp06PolicyFromWorkspace(modified, 'syn-prof-en-us'),
      text,
      parsedDocument,
      language: 'undetermined',
      section: 'methods',
      side: 'single',
      segmentId: null,
      protectedSpans,
      enableEditorial: true,
      enablePhraseCheck: false,
      maxFindings: 5000,
    });
    expect(undetOut.findings.some((f) => f.observedSurface === 'greyscale')).toBe(false);
  });
});
