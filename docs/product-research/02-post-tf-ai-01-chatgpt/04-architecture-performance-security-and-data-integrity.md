# 04 — Architecture, performance, security, and data integrity

## Current architecture

Pinned source separates route workspaces, feature controllers/providers, application planners, domain schemas and repositories, browser storage adapters, and server-side provider/session code. Canonical library, staging, phrasebank, review inbox, session work, and semantic index have distinct storage/scoping rules. That separation is a trust feature.

## High-priority integrity finding

See TF2-CGPT-F-001 in report 02. The key invariant is not merely “operation IDs are deterministic.” Recovery must prove that the exact planned batch and payload committed, and that the receipt belongs to the source collection whose rows it claims. Current source checks batchId if a canonical batch record exists, but its fallback accepts all operation IDs present in audit. The planned validation must distinguish:
1. exact same-plan retry after interrupted receipt;
2. another collection built from identical source/mapping and therefore same rowId;
3. same target/field but changed proposed value;
4. partial operation set after atomic batch semantics;
5. audit exists but receipt absent;
6. stale canonical generation/revision.

Future design alternatives: require canonical batch record/digest and operation-set equality; include immutable plan identity in op IDs; or fail closed and demand manual reconciliation when exact plan ownership cannot be established. Preserve bounded operations and dependency grouping. Do not assert cross-store atomicity: canonical write and staging receipt live in separate stores and need an explicit recovery protocol.

## Storage and schema

G04 defines RAM-only default staging, opt-in saved collections, raw file non-retention, strict allowlist validation, row/value quotas, integrity digest, and revision/epoch conflict rejection. The staging adapter source contains field/row/collection allowlist validators and corruption handling. These are source/contract strengths; this pass did not execute IndexedDB, quota exhaustion, restore, multi-tab CAS, browser restart or corruption scenarios.

Canonical v2 and staging retain separate meanings. Do not collapse:
- imported original values;
- human-edited working values;
- canonical values;
- AI proposals;
- final selected promotion fields.

Future acceptance must assert exact field scope, preserved unselected values, protected scientific notation, provenance, current revision and no hidden search/index admission. Test recovery after canonical commit but before staging receipt, as well as user-initiated restore and duplicate retry. Existing G04/G05 contracts are not proof that all those behaviors have been independently qualified at this commit.

## AI dispatch, privacy, and security

Source review found exact outbound consent context for source, plan/packet content digests, target identities, requested fields, objective, deep review, instructions, provider/model, connection/account and credential/session epochs ([ai-review-consent.ts](https://github.com/Centaurioun/Scientific-Lexicon-App/blob/a679e7d9d2fe3840757f53520d4765db0b36d85c/src/application/ai-review-consent.ts)). Reviewed SIWC and transport slices showed loopback guards, PKCE/state checks, server-side caller authorization, request bounds and connection-epoch checks. No confirmed vulnerability was identified within that slice.

Limits: no secrets/config/browser cookies were accessed, no upstream request was sent, and not all API-key/local-model filesystem/credential lifecycle routes were reviewed. The P0 handoff’s reported timeout remains unverified. The provider transport has an AbortSignal.any-dependent client-disconnect fallback in the reviewed source; treat effects as conditional on runtime support, not as an established production defect.

## Performance and scaling

The source bounds extraction input and chunks, caps candidate occurrences, bounds AI packet sizes/groups and partitions semantic indexes by compatible model/task/storage scope. These guardrails are preferable to silent truncation. They do not demonstrate responsiveness at 2,310 candidates or 2,000 staged rows.

Proposed non-invasive evaluation plan:
- record startup and cold/warm index build separately;
- measure extraction block count, candidate count, memory and time-to-first-review;
- measure selection/filtering and row reconciliation with synthetic 100/600/2,000-row collections;
- report p50/p95 and errors only after repeated controlled runs;
- report packet bytes/group count, cancellation time, provider first-byte/body/terminal time separately using mocks before any separately authorized live request;
- observe IndexedDB transaction duration, quota behavior, cross-tab conflict and reload recovery;
- avoid claiming performance gains from source complexity or CI completion.

## Test oracle and CI

Exact-head GitHub Actions run 48018745985 succeeded on the pinned commit. The run is technical CI evidence, not proof of scientific accuracy, public user value, real provider entitlement, real data safety, accessibility, or browser behavior outside that workflow. The older native qualification report references another baseline; do not transfer its counts.

Selected G05 tests cover same-plan recovery and promotion cases, but the cross-collection identity case was not found in the reviewed test slice. Future tests should assert semantic invariants at source and end-to-end browser levels. Avoid tests that merely match source text or duplicate implementation internals.

## Structural options

- **Targeted repair:** safest near-term path; strengthen recovery identity and add exact collision test; low migration burden.
- **Incremental decomposition:** only after mapping responsibilities and profiling/coverage, extract pure review/planning/recovery components from dense workspaces.
- **Substantial rewrite:** not justified by the inspected evidence; high migration and regression cost across data, privacy and AI boundaries.

