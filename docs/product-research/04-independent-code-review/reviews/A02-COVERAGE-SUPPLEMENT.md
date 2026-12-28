# A02 coverage supplement — broader AI and local-runtime inventory

**Reviewed source:** `4fad756f14d5707373eb25423456544c89708982`

**Relation to A02:** Additional coverage for the original AI security/privacy review. This is a separate supplement; the A02 report was not edited.

**Working tree:** Only this supplement is owned by this pass; the checkout also contains the earlier A02 report.

**Execution:** Static review and test-source inspection only. No tests were run; no live AI/model request, OAuth/account access, real manuscript, or user database was used.

## Result

This expanded inventory produced **no new confirmed security/privacy finding** and did not change A02’s verdict. I found no evidence in the inspected code that local SIWC tokens are persisted, that external AI routes skip the shared caller token, that the disabled paid embedding route can reach an upstream provider, or that the local filesystem model endpoints permit arbitrary path reads. The principal residual limits remain deployment configuration, real provider semantics, runtime egress observation, and some large-module paths only skimmed as listed below.

The preceding A02 report already covers the AI consent key, Gemini route, derived semantic index schema, review-inbox retention contract and the core Discover packet state machine. This supplement adds broader API-route, SIWC lifecycle, local-model filesystem/installer, and associated test inventory. It is an inventory and bounded static inspection, not a full line-by-line audit of every 17,000+ lines in these ownership areas.

## Route inventory

All files under `src/app/api/` were enumerated. The following routes received a **trust-boundary/API skim** (entry checks, input limits, egress or filesystem action, response shape); the listed primary routes received **substantive source review** as noted.

| Route | Coverage and source-supported disposition |
|---|---|
| `src/app/api/ai-review/gemini/route.ts` | **Substantive** in A02: caller gate before body read, configured credential/model checks, quota, bounded JSON body, provider transport signal, normalized response, sanitized catch/final release. |
| `src/app/api/ai-review/claude/route.ts` | **API skim:** follows the same external caller, server-key, strict-model, quota and bounded-body structure as Gemini; transport supports abort. No route-specific bypass identified. |
| `src/app/api/ai-review/chatgpt/route.ts` | **Substantive** in A02 and this pass’s route inventory: explicit `chatgpt-plan`/`api-key` mode, external caller gate, no silent fallback, plan account/epoch header match, local consent guard, quota, bounded body and provider/session invocation. |
| `src/app/api/ai-review/status/route.ts` | **Substantive** in A02: public status response includes configuration/reachability metadata but not provider bearer/API secrets. Treated as intentional UI status; deployment policy on public operational metadata remains unverified. |
| `src/app/api/ai-auth/chatgpt/start/route.ts` | **API skim:** loopback/same-origin mutation guard, runtime and eligibility gate, bounded body, explicit saved-account selection, pending attempt state; no credential is accepted from the request body. |
| `src/app/api/ai-auth/chatgpt/status/route.ts` | **API skim:** loopback guard and `no-store`; returns connection status/model metadata, not token values. |
| `src/app/api/ai-auth/chatgpt/models/route.ts` | **API skim:** guarded local mutation-style request, requires active server session, fetches account-scoped model list and returns IDs/names only. |
| `src/app/api/ai-auth/chatgpt/test/route.ts` | **API skim:** loopback guard, bounded body, per-session test quota, synthetic prompt, active credential epoch/account recheck, no token returned. |
| `src/app/api/ai-auth/chatgpt/disconnect/route.ts` | **API skim:** loopback guard, clears session and attempts provider revocation; response reports whether credentials existed, never returns them. Revocation uncertainty is not independently tested here. |
| `src/app/api/ai-auth/chatgpt/registrations/route.ts` | **API skim:** loopback guard, 1 KiB body cap and accountRef validation, invalidates pending account authorization and attempts session clear/revoke before metadata removal. See registration-removal tests below. |
| `src/app/api/embeddings/gemini/route.ts` | **Substantive skim:** paid remote embeddings are fail-closed retired (410); route still requires caller auth and bounded body and has no upstream fetch path. This is intentional policy, not an active provider path. |
| `src/app/api/writing-qa/advisory/route.ts` | **Substantive skim:** requires shared caller auth before body parsing, exact payload digest, separate ChatGPT mode, local guard/account epoch for SIWC, provider-specific credential resolution, quota and signal propagation. It is a distinct external passage route and was not central to A02’s original packet planner analysis. No unauthorized dispatch path found in inspected branches. |
| `src/app/api/local-model/asset/route.ts` | **Substantive** for trust boundary: loopback guard before filesystem read; exactly one manifest-relative `path`; allowlisted manifest key and verified local asset reader; no-store response. |
| `src/app/api/local-model/manage/route.ts` | **API skim:** loopback guard with required Origin before JSON parse; strict action enum and no custom path; actions limited to install/repair/cancel/clear. Body parser itself uses `req.json()` without an explicit byte cap; schema limits values/actions but not raw body bytes. This is a local loopback-only resource-exhaustion hardening opportunity, not a confirmed exploit from the reviewed boundary. No finding raised because the route accepts only a tiny strict schema and requires same-origin browser metadata; a focused oversized-body rejection test would make the limit explicit if desired. |
| `src/app/api/local-model/status/route.ts` | **API skim:** loopback guard before filesystem inspection, no-store, optional force rehash. |
| `src/app/api/local-model/ort-runtime/[file]/route.ts` | **Substantive** API review: no loopback guard, but reads only an eight-entry hardcoded ONNX Runtime package filename allowlist beneath `node_modules/onnxruntime-web/dist`, rejects traversal/symlink/non-file, and returns runtime assets, not user/model-directory data. Public route is intentional for browser runtime asset loading; package integrity/configuration was not independently audited here. |

## Server and identity lifecycle inventory

### Substantive review

- `src/server/ai-provider-transport.ts`: A02 reviewed the caller gate (`verifyAuthorizedExternalCaller`), process-local quota, body cap and approved provider transport. This pass additionally checked route consumers and the downstream writing-QA use. The quota map is process-local, so it does not enforce a shared quota across multiple server instances; that is a documented deployment limitation here, not a source-level bypass of the configured token gate.
- `src/server/local-model/loopback-guard.ts`: Read the guard. Filesystem-serving/mutation calls require explicit loopback mode bound to `127.0.0.1`, exact Host, no conflicting forwarding headers, the custom request header, `Sec-Fetch-Site: same-origin`, and exact Origin for mutations. The guard rejects before filesystem actions.
- `src/server/siwc/siwc-session-store.ts`: Read the session lifecycle and request guard. SIWC credentials live in a process-global RAM map keyed by 256-bit random session IDs; browser cookie is HttpOnly, SameSite=Lax, bounded to eight hours, and not exposed to client JS. Disconnect increments epochs, aborts registered operations and clears credentials. Local use is disabled in production and recognized hosted environments.
- `src/server/siwc/siwc-metadata.ts`: Read validation and filesystem persistence. Persisted data contains only bounded registration metadata (account reference, subject, client ID and timestamps), not access/refresh/ID tokens. The metadata file is size-bounded, regular-file/no-follow checked, written atomically with mode 0600 under a 0700 directory; entries are schema-validated and mutation serialized in-process.
- `src/server/local-model/local-model-filesystem.ts`: Read manifest-key normalization, root and leaf containment, symlink checks, no-follow open, expected-size and digest verification, and priority-source asset read. It rejects path encodings/traversal/unlisted keys and protected SafeTensors/VIP directories. The inspected code uses TOCTOU defenses and does not accept arbitrary user paths from the route.

### API skim / targeted ranges only

- `src/server/siwc/siwc-core.ts`: skimmed API surface and tests for PKCE/state/nonce construction and callback state validation; no current defect observed.
- `src/server/siwc/siwc-runtime.ts`: targeted review of consent identity across refresh/dispatch, abort wiring, expected account/epoch checks, and token revocation paths. Not a complete 1,135-line review.
- `src/server/local-model/managed-local-installer.ts`: targeted skim of explicit install/cancel, pinned manifest, allowed Hub/CDN redirect checks, `credentials: 'omit'`, bounded download and integrity verification references. Not a complete installer audit.

## Browser AI/local/index inventory

- `src/features/ai-session/AiSessionProvider.tsx`, `src/features/ai-session/ai-session-store.ts`: targeted review. Caller token is held in React session state, starts empty, is not persisted by this store, increments a session epoch on change, and is cleared with epoch advancement. Request headers are constructed from the in-memory token. Status fetch uses `no-store`; status handling does not receive server tokens.
- `src/features/local-model/LocalModelProvider.tsx`: reviewed the public provider API and explicit install/repair/cancel/clear/load/unload/embed methods; no startup auto-load or silent provider fallback indicated by API surface. This is not a full UI lifecycle audit.
- `src/features/local-model/local-host-bridge.ts`: targeted skim of same-origin fetch configuration and local-only bridge methods. Its calls use same-origin credentials, no-store and the required custom local-model header; hosted mode does not intentionally probe loopback, as covered by tests.
- `src/features/local-model/local-model-installer.ts`, `browser-model-cache.ts`, `transformers-embeddinggemma2.ts`, `local-model-types.ts`: API/contract skim, not full implementation audit. Relevant source indicates explicit installation, manifest admission, pinned asset path mapping, no implicit model load/download during startup, abortable load/download and local inference; transport credentials are omitted for model asset fetches. Asset integrity and traversal checks are substantive in the server filesystem path above.
- `src/features/semantic-index/SemanticIndexProvider.tsx`, `semantic-index-coordinator.ts`, `semantic-index-types.ts`: API/contract and lifecycle skim. Associated tests cover local index lifecycle/invalidation, stale generations, cancellation, retry-failed-only and cache epoch conflict. A02 substantively reviewed the durable adapter/schema boundary; coordinator internals were not read line-by-line.
- `src/adapters/storage/derived-semantic-index.ts`: A02 reviewed the storage contract, allowed durable record kinds, noncanonical database isolation, and content/epoch schema. This pass also checked the associated incremental index test coverage. No database runtime inspection performed.
- `src/adapters/storage/review-inbox-store.ts`: A02 reviewed retention and forbidden-field contract plus validation entry points. Large implementation not read line-by-line; persisted row filtering, validation, expiry and purge need adapter-level runtime qualification to prove behavior across all legacy/corrupt database states.

## Associated tests inspected by source (not executed)

- External provider and route behavior: `tests/unit/fc03-guarded-generative-ai.test.ts`, `tests/unit/tf-ai-01-consent-bound-routes.test.ts`, `tests/unit/tf-ai-01-discover-consent-bound-route.test.ts`, `tests/unit/tf-ai-01-chatgpt-mode.test.ts`, `tests/e2e/tf-ai-01-provider-connectivity.spec.ts`.
- Consent and session races: `tests/unit/siwc-session-store.test.ts`, `tests/unit/siwc-runtime.test.ts`, `tests/unit/tf-ai-01-registration-removal.test.ts`, `tests/unit/ai-session-status.test.ts`.
- Local model filesystem and bridge: `tests/unit/fc04-local-model-directory.test.ts` includes loopback route guards, traversal/encoded separators, symlink and file substitution rejection, pinned-size/hash mismatches, credentials omitted on model fetch, hosted bridge avoidance, and stale source-generation asset responses.
- Semantic index and retained review: `tests/unit/fc06-incremental-semantic-index.test.ts`, `tests/unit/tf-ai-01-g02-saved-lexicon-inbox.test.ts`, `tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts`, `tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts`, `tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts`.
- The route tests above use synthetic credentials and intercepted fetches. Their existence is evidence of intended coverage, not test results from this review.

## Coverage limits and follow-up

1. No hosted app, reverse proxy, TLS/CORS, external access-token provisioning, secret rotation, multi-instance deployment, logs, telemetry, or operational incident handling was inspected. Do not treat a source-level caller token check as a hosted deployment certification.
2. No live provider request was made. Cancellation after upstream dispatch cannot establish whether a remote provider completed or billed the request; user-visible `unknown` handling remains the correct uncertainty boundary.
3. The loopback model manager’s JSON body has no explicit raw byte ceiling even though it has a strict action schema. A small body-size cap and a test that an oversized payload is rejected before parse would be a targeted defense-in-depth improvement. Current route requires loopback/same-origin guards and offers only fixed actions; this was not elevated to a confirmed vulnerability.
4. Public `/api/ai-review/status` reveals provider configuration flags/model IDs/reachability metadata. No credential is returned. Whether such metadata is acceptable on a public deployment is a deployment choice not established by the application’s source contract.
5. No real manuscripts, private lexicons, user data, paid operations or live accounts were used. No tests were run.

## Six-Cycle reconciliation

1. **Intent and scope:** expanded the bounded source inventory at the exact supplied SHA without changing product code or A02.
2. **Architecture and semantics:** separated external-provider authentication, local loopback access, SIWC browser session identity, server RAM credentials, durable registration metadata and local derived vectors.
3. **Evidence and reuse:** used Trail first; the index exposes only two unrelated qualification helpers, so route/file inventory and exact source searches followed. Existing synthetic tests were inspected as intended discriminating evidence, not counted as executed verification.
4. **Failure and integrity:** checked unauthorized egress ordering, mode fallback, account epochs, callback/request origin boundaries, model-file traversal/symlink/size/hash checks, opted-in retained data, and the public static runtime asset route. No confirmed leak or bypass emerged.
5. **Efficiency and delivery:** no product correction is proposed. The only targeted defense-in-depth suggestion is a small raw-body limit for local model management; no finding is asserted.
6. **Challenge and reconcile:** remaining claims are explicitly limited by skims of large installer, runtime, coordinator and review-store implementations, plus absent deployment/runtime validation. The source and associated tests inspected do not support stronger assurance.

## Explicit omissions

- `src/server/local-model/managed-local-installer.ts`, `src/server/siwc/siwc-runtime.ts`, `src/features/local-model/local-model-installer.ts`, `browser-model-cache.ts`, `transformers-embeddinggemma2.ts`, `src/features/semantic-index/semantic-index-coordinator.ts`, and `src/adapters/storage/review-inbox-store.ts` were not reviewed line-by-line.
- Remaining `src/app/api` routes outside the AI, SIWC, embeddings, writing advisory and local-model inventory were not security-audited by this supplement. The route inventory confirms no API file was omitted from enumeration, but this supplement does not claim substantive review of unrelated routes.
- No implementation, source/test edits, package changes, or Git commits were made.
