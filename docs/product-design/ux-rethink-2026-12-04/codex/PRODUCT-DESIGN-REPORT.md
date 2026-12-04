# Product Design — Whole-product audit and IA exploration

## Audit scope and evidence

Product: TermForge, a local-first scientific terminology and academic-language workbench, EN/TR first. This is a combined UX and accessibility **source audit** at immutable baseline `82493fa4368a8e35373e77250fecd33ad19ef986`. Seven independent reviewers inspected their bounded code and existing documentation/test evidence; the coordinator reconciled routes, capability status, cross-workspace handoffs and safety boundaries.

The current application was not running in a permitted isolated browser during this pass. No current interface screenshots or interactions were captured. The five owner-supplied screenshots are described in the shared assignment but were not attached as inspectable image files here; they are reported as **owner-reported evidence**, never as current Codex observations. Existing screenshots and old design previews were not treated as current audit evidence. The Figma frames in this assignment are proposed mockups, not observations.

The audit covers eight routes: `/`, `/extraction`, `/library`, `/enrichment`, `/turkish`, `/writing-qa`, `/phrasebank`, and `/exchange`; cross-cutting Global Search, settings, local model/runtime/index, AI connections, local persistence and approval boundaries are also included. Existing tests and the functional report were read as source-of-contract evidence, not executed during this assignment.

## User goal

Help researchers, academics, translators and editors find a task, understand what the system can do now, work with scientific terms and evidence, and approve changes safely without learning implementation jargon. Biomedical/dental examples are demanding use cases, not the only domain.

## Confirmed strengths

- The current shell already provides four recognizable hubs and a Cmd/Ctrl+K Global Search shortcut. Search also supports route and document intents, not just term lookup ([`AppHeader.tsx`](../../../../../src/components/AppHeader.tsx#L12), [`GlobalSearchDialog.tsx`](../../../../../src/features/global-search/GlobalSearchDialog.tsx#L12)).
- The product distinguishes concept identity from expressions and carries multilingual variants, evidence, provenance, relations and review history. Duplicate handling distinguishes exact clusters, case variants, historical inactive forms and reviewed homonyms; collision decisions do not silently merge meanings ([`duplicate-policy.ts`](../../../../../src/domain/duplicate-policy.ts#L164)).
- Discover and Turkish analysis preserve useful evidence classes. Exact matches, possible suffix hypotheses and new surface candidates must remain distinct; Turkish morphology is explicitly not a full analyzer ([`TurkishWorkspace.tsx`](../../../../../src/features/turkish/TurkishWorkspace.tsx#L61)).
- Human approval, backup opportunities, revision checks and external-transfer consent are important existing contracts, not incidental implementation details. The redesign preserves them.
- Existing responsive CSS, focus-visible styling and keyboard behavior provide a foundation, though actual reflow and assistive-technology behavior were not checked here ([`globals.css`](../../../../../src/app/globals.css#L78)).

## Notable risks from source and owner evidence

1. **Settings discoverability — high.** There is no Settings header destination. Search intents open a read-only settings inspection inside Academic Studio, placing system setup under a writing task ([`AppHeader.tsx`](../../../../../src/components/AppHeader.tsx#L12), [`WritingQaWorkspace.tsx`](../../../../../src/features/writing-qa/WritingQaWorkspace.tsx#L557)). The owner's report of not finding settings is consistent with this source evidence.
2. **Workspace grouping hides routes — high.** Turkish is visually grouped under Discover, Source Enrichment under Lexicon, and Phrasebank under Academic Studio; each is a separate route and has cross-workspace entry points ([`AppHeader.tsx`](../../../../../src/components/AppHeader.tsx#L20), [`page.tsx`](../../../../../src/app/page.tsx#L18)). Users may need to know the parent workspace before navigating.
3. **Technical language competes with task language — high.** Terms such as Top-N, RRF, RAM-only, canonical, surface, STS, staging, MISSING_LANGUAGE and implementation package IDs appear beside research tasks. In Turkish workflows, a second interface-language toggle sits alongside text-analysis language. This risks confusing UI locale, source language and evidence confidence.
4. **Discover setup is complex before the user reaches evidence.** Source language, field, document scope, Top-N and filters are configurable; advanced settings start open, and changing some run parameters clears the current run and requires analysis again ([`ExtractionWorkspace.tsx`](../../../../../src/features/extraction/ExtractionWorkspace.tsx#L155), [`ExtractionWorkspace.tsx`](../../../../../src/features/extraction/ExtractionWorkspace.tsx#L2021)).
5. **Settings have multiple readiness stages.** Installed files, loaded runtime, index coverage and per-query engine are different states. Current exact+lexical search remains available when semantic readiness is absent. An owner's reported settings 0/0 against a populated library is an investigation question; source inspection did not establish a bug or shared-origin mismatch.
6. **Enrichment presents qualification mechanics as an ordinary task.** The current route is synthetic-only with G4/G5 boundaries, bounded selection, packet construction and a blind-slot workflow; it does not offer live source enrichment ([`EnrichmentWorkspace.tsx`](../../../../../src/features/enrichment/EnrichmentWorkspace.tsx#L506)).
7. **Data safety is precise but its task entry is dense.** Human-readable export is not a backup. Lexicon and Phrasebank are independently stored and restored; the workspace bundle checks consistency but does not provide combined atomic destructive restore. General untrusted CSV/TSV import and combined restore remain unavailable ([`BackupPanel.tsx`](../../../../../src/features/exchange/BackupPanel.tsx#L480), [`workspace-bundle.ts`](../../../../../src/application/workspace-bundle.ts#L360)).
8. **Accessibility and visual limits.** We did not inspect rendered current UI, calculate the full color contrast matrix, use VoiceOver, check 200/400% zoom, forced colors, reduced motion, keyboard journeys, or test Turkish text expansion. The existing static design reference explicitly is not a responsive implementation or WCAG conformance result ([`FIGMA-FRAME-INDEX.md`](../../../../../docs/overhaul/FIGMA-FRAME-INDEX.md#L1)).

## Three Product Design directions

All directions were compared using the same populated terminology scenario: find the missing Turkish translation for `alveolar crest`, then review `cementum` where two meanings must remain distinct. A second comparison task is to locate model readiness and decide whether a local hybrid search is available. These are architecture directions and estimates, not user-tested visuals or measured task times.

### A. Evolutionary — keep the four hubs, make tasks visible

Retain Discover / Lexicon / Academic Studio / Data Management. Add a persistent Settings destination. Within each hub, show task choices in plain language before lower-level tabs. Give `/turkish`, `/enrichment` and `/phrasebank` stable labeled sub-navigation and preserve their direct routes. On Lexicon, make “Find a term,” “Complete missing information,” and “Compare possible duplicates” first-level actions.

**Journey:** header → Lexicon → task choice → term list → missing-translation action → reviewed concept. For model setup: Settings → Local models → install/load → Semantic index → search readiness.

**Benefits:** smallest navigation change; preserves user familiarity and testable route structure. **Risks:** hub taxonomy and nested-feature problem remain; Settings grows a fifth destination and hub home screens may become task directories.

### B. Clean slate — start from the job

Replace workspace-first navigation with a task launcher: Find terms in text; Manage terminology; Write or translate; Protect data; Settings and readiness. The landing surface can offer next work only when a local library is present; it must not infer scientific correctness or auto-apply work. Feature identity stays visible inside the task (e.g., Turkish form analysis, Phrasebank) and can be deep-linked.

**Journey:** “Manage terminology” → choose search / fill gaps / compare meanings → task-specific list → evidence and human decision. Model readiness appears in Settings and at the exact action needing it.

**Benefits:** aligns navigation with user intent and exposes formerly nested tasks. **Risks:** less predictable for power users who navigate by established workspaces; risks a broad dashboard becoming a second layer before work begins; onboarding does not prove the right task labels.

### C. Hybrid — task-first workbench with explicit feature scope (proposed preference)

Persistent left navigation groups four user jobs—Find terms in text, Manage terminology, Write & translate, Data & recovery—with visible Settings and Global Search. The work area shows task choices and keeps feature scopes local (Concepts / Expressions / Possible duplicates / Relations). Contextual readiness appears near affected actions. It combines workspace continuity with direct task entry; it is not simply adding more tabs.

**Journey:** Manage terminology → search / fill a translation / compare meanings → evidence-backed record; Settings → Local models / Semantic index / AI connections / Privacy & storage / Advanced; direct links preserve task and filters when safe.

**Benefits:** discoverable jobs, shared shell and clear contextual state. **Risks:** side navigation consumes narrow-screen width; section labels and the division between Settings categories need tree testing; contextual status can still overload the work area.

Figma reproduces these alternatives independently as editable native frames, not as a transfer of Product Design generated imagery. See [Figma report](FIGMA-DESIGN-REPORT.md).

## Journey maps and content recommendations

### Find and approve a term

1. Choose **Find terms in text**; clarify supported input and session retention.
2. Set text language and analysis scope separately from interface language.
3. Review grouped evidence labeled **Exact match**, **Possible inflected form**, and **New candidate**.
4. Select candidates; show total eligible and filtered coverage, not only the visible page.
5. Preview proposed changes and protected/source history; explain backup and write scope.
6. Human approves; conflict or stale revision returns the user to fresh review; then link to the updated concept.

### Review terminology gaps

1. Choose **Complete missing information** from the Lexicon.
2. Choose purpose: add translation, definition, or evidence. Explain “missing” is an open gap, not an error.
3. Select scope and verify coverage. Distinguish the currently available synthetic qualification flow from future real-source work.
4. Compare source and suggestion; keep meanings separate unless a person records otherwise.
5. Approve in a bounded, backed-up change set; never imply a similarity signal is truth.

### Check Turkish forms

Use **Check Turkish forms** as a distinct task. Keep UI locale independent from text analysis language. Use the literal result labels **Exact form**, **Possible suffix match (hypothesis)** and **Unmatched form**. State session-only/read-only termbase choice up front. Do not present the hypothesis as confirmed morphology.

### Whole-library AI review — proposed

This is new scope. Offer all / filtered / selected scope; review goals; provider/local/manual path; exact field-and-source preview; packet cap and coverage; cancel/retry and partial failure; diff review; accept/reject; conflict check, backup and approval. No direct Codex integration exists in the inspected baseline. Direct integration is a feasibility option; manual bounded packet exchange is also a proposal, not current whole-library capability. No automatic library writes.

### Academic language work

Present task choice: **Check a manuscript**, **Compare English and Turkish**, or **Find academic phrases**. Keep source passage, applicable rule, suggestion and rationale together. Explain advisory nature and session retention. Review every suggested paragraph pairing before QA. Phrasebank is a separate local store from the scientific Lexicon and should say so at the point of transfer.

### Protect data

Name tasks **Export a table**, **Back up data**, **Restore data**, and clearly gated **Import terminology**. Say export is readable and not restorable. State whether the Phrasebank store is included and what is excluded. Progressive restore steps retain backup opportunity, revision/digest checks, explicit replacement acknowledgment and typed confirmation; do not suggest cross-store atomic restore.

### Terminology glossary proposal

| Current/technical phrase | User-facing wording | Keep technical detail |
|---|---|---|
| Canonical library / termbase | Approved terminology / saved term list | Optional record/storage detail |
| Surface | Form in the text | Technical diagnostics |
| Top-N | Highlight up to | Exact cap and eligible-set detail |
| RRF / hybrid | Local combined search | Explain ranking method in details |
| RAM-only | Kept for this session | Memory lifecycle detail |
| Unknown candidate | New possible term | Distinguish from verified concept |
| Morphology hypothesis | Possible suffix match | State it is not confirmed |
| Staging / commit | Review changes / approve changes | Keep exact transaction receipt in details |
| Blind slot | Independent review response | Qualification mode only |
| Source enrichment | Complete or verify term information | “Synthetic qualification only” if current state |

## Six-cycle refinement

1. **Intent and requirements.** Start at jobs across the whole product, not existing route count. Users need scientific nuance, translation and provenance; desktop is primary with 390px reflow also required. Never alter real library data in design work.
2. **Independent mental models.** Compared hub-first continuity, task-launcher clean slate, and hybrid persistent task groups. Kept comparable scenario and screen hierarchy for all three.
3. **Evidence and falsification.** Route code establishes hidden child routes and hidden Settings. Existing contracts establish human approval, session-only content and multiple model/index states. Assignment identifies user discovery pain; those observations are not a new interview. The design does not claim the 0/0 owner screenshot is a bug.
4. **Adversarial and scientific review.** A matching string can be a homonym; a Turkish suffix result can be a hypothesis; external provider configuration is not reachability; a table export is not a backup; partial index coverage can retain lexical fallback; a stale review must not write; an enrichment qualification screen must not masquerade as live research.
5. **Feasibility and friction.** Prefer progressive disclosure over simplifying away evidence. Keep existing routes/deep links, but test a simpler shell separately. Proposed whole-library work needs scope, cost/privacy preview, bounded outputs and transactional commit design before any implementation. Task time estimates cannot be made credibly without usability tests.
6. **Self-critique and reconciliation.** Hybrid currently has the strongest evidence-to-discoverability balance, but the screen density may grow, the narrow nav is only a static mock, and users may still prefer hubs. Clean slate better tests the owner's “whole product” concern. Recommendation remains provisional until blind tree tests and moderated tasks compare these options.

## Validation plan before approval

- Blind tree test: locate Turkish morphology, Phrasebank, model install, semantic index, external AI connection, backup, restore and duplicate review in all three IA candidates.
- Task-based sessions with novice and returning researcher/editor roles: missing translation, same spelling/different meanings, source-language discovery, bilingual passage review, and restore preview. Capture completion, errors, misclassification, confidence and time; do not invent baseline targets before sampling.
- Test 1440×900, 1280×800, 390×844, 200% and 400% zoom, keyboard-only and screen reader; verify headings, focus, status/error announcements, non-color status cues, focus restoration, scroll behavior, contrast, reduced motion and Turkish label expansion.
- Validate “exact match / possible suffix match / new candidate,” EN/TR language separation, local/remote status, index coverage/fallback and synthetic-only import boundary with target users.
- Confirm all safety notices at the action point and preserve backup/revision/consent boundaries in the later architecture review.

## Step list and health

1. Global shell and feature discovery — **needs work**: Settings and three specialist routes are not first-class header items in source.
2. Discover setup and review — **mixed**: explicit controls and evidence exist; setup burden, technical terms and reset behavior need task testing.
3. Turkish analysis — **mixed**: cautious scope and session safeguards exist; distinguish UI locale, text language and hypothesis labels.
4. Lexicon and duplicate/homonym review — **strong contract, mixed discoverability**: rich review logic and separate meanings exist; surface tasks and evidence hierarchy should be validated.
5. Source enrichment — **gated**: deterministic missing-field listing and synthetic review are source-backed; live source work is unavailable.
6. Whole-library AI review — **not present**: proposed feature requiring separate scope and feasibility approval.
7. Academic Studio, bilingual QA and Phrasebank — **mixed**: substantial scoped tasks, but names and separate Phrasebank persistence need stronger plain-language signposting.
8. Data Management and recovery — **safety-rich, discoverability mixed**: guards are substantial; task separation and recovery steps should be easier to scan.
9. Settings, local model and search — **mixed**: state distinctions are implemented, but Settings is hidden and user-facing readiness terminology is technical.

Current-app screenshots/notes are not available in this source audit. See [screenshot index](SCREENSHOT-INDEX.md) for provenance and Figma mockup exports.
