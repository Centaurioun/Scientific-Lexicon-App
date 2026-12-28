# A02 — AI security and privacy review

**Reviewed source:** `4fad756f14d5707373eb25423456544c89708982`

**Scope:** AI provider adapters and server routes; local/external separation; caller authorization and ChatGPT account/credential epochs; packet planning and consent; grounding; cancellation, retry and unknown outcomes; privacy/retention; local models, semantic index and retrieval.

**Method:** Pinned-source static review with tests inspected. No live provider request, account access, real manuscript, or test execution was performed. Trail was queried first, but this checkout’s graph contains only two qualification helper files, so targeted source searches were used after recording that limitation.

## Verdict

**No confirmed AI security or privacy defect was found in the reviewed paths.** The source has explicit external-caller authorization before body parsing/provider egress, bounded request bodies and quotas, explicit outbound-consent binding, ChatGPT account/credential epoch checks, no automatic mode/billing fallback, and clear separation between local inference and external provider routes. This is a source review, not evidence that any deployed environment has safe secret configuration or that live provider behavior matches these contracts.

No source change is recommended from this review. The coverage gaps below are adversarial cases worth preserving in qualification; they are not findings that current code is defective.

## Findings

None confirmed at the pinned SHA.

### Reviewed controls and disposition

| Area | Source evidence | Disposition |
|---|---|---|
| External caller gate | `src/server/ai-provider-transport.ts:270-325` requires server opt-in and a matching high-entropy token, compares it timing-safely, derives a non-secret caller key, and documents that provider credentials or consent do not authenticate callers. Gemini checks this before request-body reads or upstream calls (`src/app/api/ai-review/gemini/route.ts:19-40`). | **Known control; verified statically.** Not a deployment audit. |
| Bounded external transport | `src/server/ai-provider-transport.ts:165-243, 346-380` bounds per-caller/global concurrency and request rate and streams bodies under a byte ceiling. Approved transport uses fixed provider origins, `redirect: 'error'`, bounded timeout/abort handling, and sanitized result envelopes (`src/server/ai-provider-transport.ts:995-1057`). | **Known control; verified statically.** In-memory quotas are process-local and do not establish distributed rate limiting. |
| Consent and packet binding | `src/application/ai-review-consent.ts:1-9, 19-37, 84-110, 113-178` binds exact packet plan/content digests, ordered targets, fields, task settings, provider/model/mode/account, credential/session epochs, source fingerprint and library revision; dispatch fails closed on plan/content/selection/key mismatch. | **Known control; verified statically.** Browser-side consent does not replace server caller authentication. |
| Provider/account separation | ChatGPT route requires an explicit plan or API-key mode and refuses an unconfigured selected mode without falling back (`src/app/api/ai-review/chatgpt/route.ts:45-107`). Plan requests compare account and credential epochs (`:21-36`; subsequent checks in the route), while the integration contract explicitly prohibits silent billing/mode switching. | **Known control and intentional boundary.** Actual entitlement, current catalogue and hosted/local compatibility remain outside source-only verification. |
| Local/external separation | External requests use `/api/ai-review/{gemini,claude,chatgpt}`; offline/manual review is separately represented in provider status (`src/app/api/ai-review/status/route.ts:48-66`). Local model provider exposes explicit install, clear, cancellation, load/unload and embedding operations (`src/features/local-model/LocalModelProvider.tsx:39-59`). | **Known design boundary; verified statically.** No network tracing was performed. |
| Grounding and write boundary | Discover AI review uses a bounded packet planner, hybrid/exact/lexical retrieval and local grounding (`src/application/discover-ai-review.ts:56-100, 132-177`). AI responses are proposals; canonical changes flow through separate approval and application paths. | **Known control; verified statically.** Static review does not establish scientific correctness. |
| Cancellation, retry and uncertain outcomes | Packet state includes `pending`, `running`, `completed`, `failed`, `unknown`, and `cancelled` (`src/application/discover-ai-review.ts:140-159`). `tests/unit/fc01-residual-closure.test.ts:213-398` contains discriminating coverage for retrying only failed packets and discarding stale deferred results. Provider routes pass request signals to transport; transport builds a timeout-linked signal (`src/app/api/ai-review/gemini/route.ts:133-140`; `src/server/ai-provider-transport.ts:995-1011`). | **Known control; tests inspected, not run.** Provider-side completion after client cancellation cannot be inferred from local abort. |
| Retained review data | `src/adapters/storage/review-inbox-store.ts` documents and enforces opt-in pending-review retention, restricted saved-Lexicon evaluations, forbidden credential/raw prompt/response/manuscript/vector fields, and expiration/corruption purge (notably lines 53 onward and 298). Staging has a separate explicit retention contract and no raw source default. | **Known control; tests inspected only.** Browser storage lifecycle and forensic deletion were not exercised. |
| Local semantic index | `src/adapters/storage/derived-semantic-index.ts:17-29, 32-53, 86-110` uses a separate noncanonical database and permits only approved durable record classes; its documented row shape omits raw manuscript/evidence, labels, definitions, ephemeral query vectors and credentials. | **Intentional local derived-data cache; verified statically.** No storage inspection or clear/reopen race test was run. |
| Status endpoint | `src/app/api/ai-review/status/route.ts:27-43, 48-149` returns configuration booleans, allowed model IDs, reachability state, last-success timestamps and explanatory notes, not provider secrets. | **Intentional product status surface.** Whether a deployment should expose operational metadata publicly is a deployment policy question, not a source defect established here. |

## Coverage gaps and discriminating follow-up tests

These are useful tests to keep in the qualification suite; this review did not establish that they are absent unless stated.

1. **Shared-token boundary and distributed deployment:** current limiter is process-local (`src/server/ai-provider-transport.ts:179-243`). If the endpoint is deployed with multiple instances, an integration test across two workers should demonstrate the intended quota guarantee, or deployment docs should state that the current limit is per-process. No claim is made that distributed throttling is an approved requirement.
2. **Abort after upstream dispatch:** use a synthetic fetch that records request dispatch, then abort the client and resolve/reject upstream late. Assert the UI records an uncertain/unknown outcome when completion cannot be known, never silently resends a completed packet, and never publishes a stale response. Existing packet tests cover deferred stale responses and failed-only retry but do not reproduce a real provider’s post-abort behavior.
3. **Cross-account and epoch mutation:** with a synthetic SIWC session, mutate account or credential epoch during token refresh and during deferred provider response. Assert no dispatch under mismatched consent and no result publication after mismatch. The route contains these checks; this review inspected source and existing consent route tests but did not execute a race scenario.
4. **Retention purge after expiry and corruption:** seed only synthetic review-inbox rows, then verify opted-out rows are not persisted and expired/corrupt opted-in rows are removed on reopen. This confirms the documented lifecycle at the adapter boundary, rather than merely testing pure validators.
5. **Local-only no-egress assertion:** in browser tests, install/load a synthetic local model fixture and run local embedding/retrieval while intercepting all network traffic; permit only explicitly selected model-asset acquisition and assert manuscript/query text never reaches a remote host. Source architecture separates local inference, but this review did not perform packet capture.

## Six-Cycle reconciliation

1. **Intent and scope:** bounded audit of AI security/privacy paths at the supplied immutable SHA; no implementation, live account use, or provider requests.
2. **Architecture and semantics:** checked caller identity separately from user consent and provider credentials; checked local versus external provider modes, account epochs, and the noncanonical semantic-index boundary.
3. **Evidence and reuse:** read the current provider contract, AI requirements, source routes/adapters, and associated tests. Trail’s index was too incomplete to serve as source evidence; exact source lines were inspected directly.
4. **Failure and integrity:** traced unauthenticated request ordering, bounded transport, stale responses, uncertain packet states, retention filters, and separate derived storage. No confirmed bypass or data-leak path was found in the inspected code.
5. **Efficiency and delivery:** recommend no code change. The five focused synthetic follow-ups above are narrower than broad provider retesting and do not require live credentials or real data.
6. **Challenge and reconcile:** strongest residual limits are deployment configuration, per-process quota scope, runtime network behavior, and actual account/provider semantics. These remain unverified; they do not overturn the source-level verdict.

## Omitted or unverified scope

- No live Gemini, OpenAI/ChatGPT, Anthropic, or model-hub request; no API billing or account entitlement check.
- No hosted/proxy deployment configuration, TLS/origin/CORS policy, secret rotation process, log/telemetry backend, browser storage runtime, or multi-instance quota behavior was inspected.
- No real user manuscript or private lexicon data used. No tests were executed by this reviewer.
- No judgment of model output quality, scientific validity, or G4/G5/G6 readiness.
