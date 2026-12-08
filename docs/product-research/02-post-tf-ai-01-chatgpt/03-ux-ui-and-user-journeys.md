# 03 — UX, interface, and user journeys

## Evidence boundary

No preview/browser/UI session was available. This is a source-based journey critique, not an observation of rendered layouts, click counts, mobile breakpoints, keyboard behavior, or screen-reader output. Interface claims below cite source. Proposed flows are conceptual.

## Strengths to preserve

- Home groups work around six understandable jobs instead of exposing all implementation modules at once ([app/page.tsx](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/app/page.tsx)).
- A shared app shell carries locale, model, document context, search, review inbox, and semantic index ([app/layout.tsx](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/app/layout.tsx)).
- Global search supports navigation/focus intents and unsaved navigation guards. Its canonical-terminology scope is an intentional boundary, not an omission bug.
- Discover offers research/reading layouts, candidate grouping, bounded extraction and explicit AI assistance controls. Keep the exact user-confirmation gates.
- Data Management distinguishes staging from canonical import and includes collection and promotion status instead of treating every imported row as already trusted.

## Journey J-001 — novice thesis writer

**Current source path:** home → Discover/extraction → inspect candidates and groups → create/link concepts → Library → Writing QA or Phrasebank.  
**Friction hypothesis:** The user crosses multiple workspaces and must understand which state is session-only, staged, canonical, or reusable. Re-analysis and consent state are not observed; test from exact current source in a safe synthetic browser before calling this a failure.  
**Conceptual improvement:** A document session strip can show “source → candidate decisions → lexicon entries → QA checks,” with each step showing its persistence class and a return link. No source text needs to be globally retained.

## Journey J-002 — experienced editor triaging 2,310 candidates

The assignment’s 2,310/100–200/next-day quantities are scenarios, not observed performance. Source has grouping, candidate filters, selection, curation cart, bounded batch proposal and processing limits. The key research question is whether prior completed work, uncertain provider outcomes, and revision changes remain easy to distinguish at scale. Future acceptance should measure selected items not resent, unique field coverage, work preserved after interruption, time-to-first-action, and errors requiring manual recovery under synthetic load. No performance numbers are claimed.

## Journey J-003 — translator with 600 incomplete bilingual concepts

The shared review architecture offers per-field proposals and abstentions, while the QA engine clearly states it does not score scientific/translation correctness. A useful interaction should show the term in source context, target alternatives, domain and evidence provenance, exact field selected, and unresolved reasons. The current review source and UI were not read end-to-end enough to claim field-state completeness. Validate decision fatigue and ambiguity handling with bilingual experts; do not treat a single preferred translation as universal equivalence.

## Journey J-004 — staging curator with 2,000 rows

G04 contract assembles bounded individually permitted inputs into a collection and distinguishes original values from working values. The UI contains collection creation, row selection, reconciliation, promotion readiness, backup proof and explicit approval controls. The source’s crash recovery path nevertheless has a cross-collection attribution risk (F-001). Until addressed/qualified, prioritize integrity evidence over reducing approval friction. Make five data layers legible without forcing internal terms such as digest, generation, revision or CAS on every researcher.

## Journey J-005 — manuscript and translation QA

The workspace includes single and paired modes, exact spans, selected concept/glossary context, advisory panel, findings, glossary, phrases, coverage and export tabs. These are substantial existing capabilities. Localized strings are incomplete in paired mode (F-003). Conceptual refinement: explain each finding as “observed exact match,” “morphology hypothesis,” “possible inconsistency,” or “cannot assess,” with source evidence and limitation visible. Do not color-code advisory warnings as errors without explanation.

## Alternative information architectures

### A. Keep routes; add contextual continuity (recommended to test first)

Preserve the nine destinations and their data authorities. Add a lightweight, session-scoped “current research task” rail linking source, selected candidates, concepts, phrase rules and QA findings. Save/restore only explicit, non-sensitive metadata; source retention remains a separate opt-in.

**Gain:** low migration and clear return paths. **Cost:** more persistent chrome and another context object; avoid duplicating route navigation.

### B. Selective convergence

Bring Discover, review, and lexicon actions into a shared “term workbench” with focused context panes. Keep Data & Recovery, Phrasebank and Writing QA separate. Converge shared selection/progress patterns, not the underlying data stores.

**Gain:** less workspace switching. **Cost:** complex role-based UI, larger surface, risk of hidden state and competing actions.

### C. Document-centered studio

Make a document or manually paired segment the center of the work: annotate, decide terminology, attach evidence, and run QA. Link to authoritative concepts and staged collections.

**Gain:** natural academic task continuity. **Cost:** can over-center manuscript input and weaken library maintenance, reference work, or researchers who start with a term list.

## Suggested text wireframe (conceptual)

Research task: “Periodontal review — local session”
- Source: Clinical attachment loss vs clinical attachment level (CAL) — source kept only if separately opted in.
- Term decisions: 12 reviewed / 4 unresolved / 2 stale.
- Lexicon: open concept, provenance, EN/TR forms.
- Writing checks: 3 advisory findings / 1 cannot assess.
- Continuity: Keep session in this browser? [No by default] [Choose what to retain]
- Boundaries: Canonical lexicon, staging collection, and phrase rules remain separate.

Examples such as “clinical attachment loss,” “Klinik ataşman kaybı,” p53/P53, Co/CO, CD4+/CD4++, TNF-α, and Turkish İ/I/ı/i are test inputs only. This report makes no scientific judgment about preferred Turkish translations.

## Accessibility, locale, and responsive validation

Source shows a locale gap in paired QA; all visual layout conclusions require future runtime evaluation. Acceptance proposal: keyboard-only route switching, focus return after global search, meaningful dialog labels, 200% text zoom, 390/1280/1440 px viewports, reduced motion, table overflow behavior, EN/TR length expansion, and screen-reader status announcements. Use synthetic text and a test profile only.