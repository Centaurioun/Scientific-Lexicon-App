# 04 — Architecture, performance, security and data integrity

## Cross-cutting architecture

The application separates route/features, application planners, domain contracts, persistence adapters, and server-side provider transport. This separation is not absolute: at least one application module imports an adapter-owned matcher version and several feature workspaces orchestrate UI, application and storage seams together ([A08](agent-reports/A08-engineering-quality.md)). Treat this as an incremental dependency-direction opportunity, not a demonstrated user-facing failure. Avoid line-count quotas or mechanical decomposition.

Canonical writes are proposal → exact approval → repository `apply`, with library generation, base revision, batch/op identity, digest and operation bounds checked before/inside a Dexie transaction ([`changes.ts`](../../../src/domain/changes.ts#L454-L647), [`dexie-library.ts`](../../../src/adapters/storage/dexie-library.ts#L559-L729)). Reviewed updates and stale operations fail closed. Backups validate canonical schema/digest and bounded JSON; guarded replacement rechecks the target snapshot and typed confirmation within the transaction ([`backup.ts`](../../../src/domain/backup.ts#L157-L204), [`dexie-library.ts`](../../../src/adapters/storage/dexie-library.ts#L930-L1087)). The reviewer found no canonical transaction bypass in inspected paths.

Staging has its own store, epoch/revision checks, quotas, allowlisted records and recovery format. It is noncanonical until a user-selected plan runs through the canonical gateway. RAM-only staging and explicit local persistence are intentionally different modes. Phrasebank is also a separate data type and is not included in the canonical library backup. These are important authority boundaries to preserve.

## Confirmed integrity finding: changed-plan receipt attribution

**TF2-CODEX-A04-F-001** (see full finding in [report 02](02-defects-root-causes-and-remediation.md)) is a source-confirmed recovery attribution defect in staging promotion. The failure sequence requires a canonical commit followed by a failed staging receipt write, then a staged edit/review and a rebuilt plan. Stable row/field operation IDs can survive that edit while the collection revision changes the batch ID. Recovery’s `allOpsPresentInAudit` path keys audit by op ID and does not bind each entry to the current batch/generation/payload digest. It can therefore attach a receipt from the newly built plan to the earlier canonical commit and label the new value promoted when only the old value was committed.

This is not a canonical write bypass: canonical evaluation remains digest-bound and transactional. The defect is the cross-store reconstruction decision. An independent reviewer found this sequence in current source and tied it to an ordinary supported edit/replan path; it was not executed. Medium severity and high static confidence are warranted, while runtime confirmation remains `NOT-RUN`.

**Proposed future remedy:** validate canonical batch generation and digest against the exact current planned payload; require every expected audit item to match the current `batchId`, generation and op identity; otherwise surface conflict and require human re-review. Acceptance must include same-plan crash recovery (positive control), changed-value/rebuilt-plan rejection, wrong batch/generation/digest and partial audit. Do not conflate with A03’s already covered same-plan receipt-save failure test.

## Staging and Studio suggestions

The two supplied Studio suggestions are redundant as “create” tasks: `StagingCollectionsWorkspace.tsx` and `staging-collections-store.ts` already exist and implement the described collection and Dexie features. A03 traced RAM-only default, opt-in persistence, validation, five review layers, selected promotion and receipt/recovery paths. A fresh source reviewer independently confirmed the store/adapter properties and tests for selected-field effects, batch sizing and same-plan crash recovery. The backup/rollback item on promotion is a user attestation/readiness check, not an exported backup artifact/digest and not a proven bypass. Preserve existing capabilities; do not recreate files. See [A03](agent-reports/A03-staging-promotion.md).

Remaining evidence gap is narrow: actual durable IndexedDB/tab-close/quota failure combinations and some restore-collision/replan combinations are not qualified by these static inspections. Add fault tests only where a concrete decision depends on them. No claim of a missing generic recovery mechanism is supported.

## Provider authorization and privacy

Current source has separate connection modes, caller authorization, bounded packets, provider-specific egress, payload-bound consent, server-side API credentials and loopback-only local ChatGPT registration/session behavior. SIWC response code requires terminal completion and distinguishes uncertain-after-dispatch; it has no automatic retry. These controls are source observations, not a live end-to-end test. No provider call, OAuth flow, actual subscription entitlement, cost/allowance or current vendor capability was verified.

Adversarial review narrowed several A05 proposals because their substance already exists:

- Discover and Saved Lexicon already show provider, packet/group counts, scope/context disclosure, serialized payload and re-consent boundaries. Any remaining copy question about mode/account/model/billing identity is conditional on comprehension testing.
- Packet progress, completed/failed/unknown/cancelled state, same-tab continuation, failed-only retry, explicit re-consent before retrying uncertain work and packet inspection already exist. Reload recovery is not established and may be intentionally RAM-only; adding persistence requires an explicit privacy/retention decision.
- Settings already exposes semantic index freshness and eligible/indexed/failed/skipped counts. Do not recommend a duplicate coverage panel. Relevance and bilingual quality remain unvalidated.
- Route-level normalized provider envelopes and the shared downstream grounding validator are separate from provider reachability. Keep transport-complete, response-valid and review-accepted as distinct states; do not conflate transport success with scientific acceptance.

One deployment boundary remains conditional: caller bearer authorization is kept in React session state and sent with requests, while rate state is process-local. This may be sufficient for a local single-process context; horizontally scaled deployments or hostile same-origin script conditions need a deployment-specific review. No abuse, XSS or deployment configuration was demonstrated. Local ChatGPT credentials are a separate server-side RAM session and must not be confused with this caller token.

## Performance and test evidence

The repository has useful adversarial unit and browser tests, a dependency gate, pinned dependencies and a native workflow. The performance spec includes 5k/10k synthetic repeated spans, result completeness, pagination and measurement but no latency threshold. This is a measurement limitation, not a verified performance defect. A08 recommends separate repeated mixed-workload distributions and controlled-runner budgets only after baseline variance is known; avoid flaky thresholds in ordinary CI.

Existing tests do not replace current exact-head hosted evidence. This research did not run test/build/typecheck/audit/benchmark or query Actions. Historical qualification documents refer to earlier commits and cannot qualify `a679e7d…`. Current workflow declarations are not execution evidence.

## Engineering improvements and future validation

1. Add a static dependency rule with documented exceptions and a feature → application → domain → adapter → E2E ownership map. Do not move contracts wholesale without a maintenance need.
2. Keep state owners explicit in large coordinators; split only where an actual change repeatedly spans unrelated responsibilities. `StagingCollectionsWorkspace` is large but no functional defect follows from line count.
3. Use isolated deterministic browser barriers for the changed-plan promotion case and any durable IndexedDB fault path; keep canonical and staging stores as separate authorities.
4. If a workload budget is desired, measure repeated runs on named native runners for mixed-length, Turkish-symbol and staged workloads; report distributions, environment and completeness before setting thresholds.
5. Preserve payload privacy in diagnostics: no manuscript text, credentials, raw prompts or tokens in telemetry/logs.

No tests, builds, browser sessions, provider requests or database operations were performed in this research.
