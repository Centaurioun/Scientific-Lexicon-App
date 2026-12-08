# Annex 05 — AI Providers, Authentication, Consent, Packet Execution & Semantic Retrieval

- **Specialist**: Specialist 5 (`ai-res`)
- **Workspace**: `/Users/yusuf/Repos/Scientific-Lexicon-App-research-antigravity`
- **Pinned Commit**: `a679e7d9d2fe3840757f53520d4765db0b36d85c`
- **Owned Modules**:
  - `src/app/settings/page.tsx`
  - `src/features/ai-session/*`
  - `src/features/local-model/*`
  - `src/features/semantic-index/*`
  - `src/features/settings/*`
  - `src/server/*`
  - `src/application/ai-providers.ts`
  - `src/application/ai-review-consent.ts`
  - `src/application/hybrid-retrieval.ts`
  - `src/application/semantic-similarity.ts`
  - `src/domain/local-model-manifest.ts`
  - `src/domain/semantic-embeddings.ts`
  - `src/components/AiConnectionSettingsPanel.tsx`
  - `src/components/LocalChatgptConnectionCard.tsx`
  - `src/components/LocalModelInstallCard.tsx`

---

## 1. Architecture Trace

### 1.1 AI Provider Transport (`src/server/ai-provider-transport.ts`, `src/application/ai-providers.ts`)
- **Caller Authorization Gate**: `verifyAuthorizedExternalCaller` requires `TERMFORGE_EXTERNAL_AI_ENABLED=true` and `TERMFORGE_AI_ACCESS_TOKEN` (length >= 16) via `isExternalAiEndpointAuthConfigured()`. It compares `x-termforge-ai-token` or `Authorization: Bearer` using `timingSafeEqual`. Consent alone never authorizes server-side provider egress.
- **Rate & Concurrency Quota**: `acquireTransportQuota` enforces per-caller bounded concurrency and rate quota in single-process memory (`serverQuotaLimiter`).
- **Byte-Bounded Intake & Validation**: `readBoundedUtf8RequestBody` enforces `MAX_AI_REVIEW_HTTP_BODY_BYTES` (288 KiB) and `MAX_EMBEDDING_HTTP_BODY_BYTES` (128 KiB) before UTF-8 decoding or `JSON.parse`. `validateDiscoverAiReviewRequest` and `validateStudioAdvisoryEnvelopeRequest` validate strict Zod schemas, recompute `packetDigest`, and enforce model allowlists (`ALLOWED_PROVIDER_MODELS` in `src/application/ai-providers.ts`).
- **Upstream Execution**: `invokeApprovedProviderJsonPrompt` dispatches to approved endpoints (`resolveApprovedProviderEndpoint`) with `redirect: 'error'` and `createUpstreamAbortSignal` (default 30s timeout). `parseUpstreamProviderJsonResponse` detects HTML gateway/proxy intercepts (`unreachable-gateway-intercept`).

### 1.2 SIWC / ChatGPT Local Pathway (`src/server/siwc/*`, `src/features/ai-session/*`)
- **RAM-Session Runtime**: `src/server/siwc/siwc-runtime.ts` manages OpenID discovery (`https://auth.openai.com/.well-known/openid-configuration`), OAuth token exchange (`SIWC_TOKEN_URL`), model listing (`SIWC_MODELS_URL`), and SSE inference (`SIWC_RESPONSES_URL`, 180s timeout).
- **Credential Separation**: `resolveProviderCredentialForExecution` in `src/server/ai-provider-transport.ts` explicitly notes that ChatGPT plan OAuth is handled by the local SIWC RAM-session runtime and never accepts a browser-pasted bearer token.
- **Session State**: `src/features/ai-session/ai-session-store.ts` tracks `callerAccessToken`, `sessionEpoch`, `localChatgptPlanReady`, `localChatgptSelectedModelId`, `localChatgptAccountRef`, `localChatgptCredentialEpoch`, and `localChatgptModels`. Changing or clearing `callerAccessToken` increments `sessionEpoch`.

### 1.3 Gemini Studio Managed Caller (`src/server/ai-provider-transport.ts`)
- `resolveProviderCredentialForExecution('gemini')` reads `process.env.GEMINI_API_KEY?.trim()`.
- `invokeApprovedProviderJsonPrompt` checks `isPlaceholderGeminiApiKey`, targets `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent` with `x-goog-api-key`, `User-Agent: aistudio-build`, `responseMimeType: 'application/json'`, and omits `temperature` for `gemini-4-*` models.

### 1.4 Consent, Epoch & Grounding (`src/application/ai-review-consent.ts`)
- `computeAiReviewConsentKey` (schema `v: 2`) binds human dispatch authorization to: `sourceKind`, `planDigest`, `packetContentDigests`, `orderedTargetIds`, `requestedFields` (deduped & sorted), `objective`, `deepReview`, `customInstruction` (trimmed), `provider`, `model`, `connectionMode`, `accountIdentifier`, `credentialEpoch`, `sessionEpoch`, `sourceFingerprint`, `libraryGeneration`, `libraryRevision`, and `researchField`.
- `validateAiReviewConsentForDispatch` fails closed on any mismatch between `consentedKey`, `activePlan`, and live `AiReviewConsentContext`.

### 1.5 Local EmbeddingGemma 2 & Semantic Index (`src/domain/local-model-manifest.ts`, `src/domain/semantic-embeddings.ts`, `src/features/local-model/*`, `src/server/local-model/*`, `src/application/hybrid-retrieval.ts`, `src/application/semantic-similarity.ts`)
- **Pinned Model**: `embeddinggemma-2-ONNX-q4-text` (`onnx-community/embeddinggemma-2-ONNX` at `daa72c51243991dfcaf9f9137d2c573d8f7790c0`, 768 dims, `l2-unit-v1`, `@huggingface/transformers` `4.3.2`, `onnxruntime-web` `1.31.0-dev.20260914-8d85527a0`).
- **Loopback Guard**: `src/server/local-model/loopback-guard.ts` (`verifyTrustedLoopbackRequest`) requires `TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE=true`, `127.0.0.1` bind host, matching `Host` header, and `LOCAL_MODEL_CUSTOM_HEADER` (`x-termforge-local-model-request: 1`). `src/features/local-model/local-host-bridge.ts` (`isBrowserLoopbackHostContext`) checks `window.location?.hostname === '127.0.0.1'`.
- **Hybrid Retrieval & Similarity**: `src/application/hybrid-retrieval.ts` and `src/application/semantic-similarity.ts` combine deterministic lexical matching with local EmbeddingGemma 2 vectors, enforcing task-profile compatibility (`retrieval-query` -> `retrieval-document`, `sts-similarity` <-> `sts-similarity`).

---

## 2. Category A — Defects (`TF2-AG-F-5xx`)

- **`TF2-AG-F-501` — Single-process in-memory rate/concurrency limiter (`acquireTransportQuota`)**
  - **Evidence**: `src/server/ai-provider-transport.ts` L39, L327–344 (`serverQuotaLimiter` is explicitly documented as `single-process memory scope`).
  - **Impact**: In multi-worker or serverless deployments, per-caller rate and concurrency limits do not coordinate across processes, allowing quota bypass.

- **`TF2-AG-F-502` — Loopback host bridge silently disables when accessed via `localhost`**
  - **Evidence**: `src/features/local-model/local-host-bridge.ts` L17–20 (`isBrowserLoopbackHostContext` checks `window.location?.hostname === '127.0.0.1'`) and `src/server/local-model/loopback-guard.ts` L78–90 (`verifyTrustedLoopbackRequest` requires `Host: 127.0.0.1:<port>`).
  - **Impact**: Developers or users opening `http://localhost:3000` instead of `http://127.0.0.1:3000` see the local disk model bridge disabled without an actionable redirect or host-mismatch explanation in the UI.

---

## 3. Category B — Improvements (`TF2-AG-I-5xx`)

- **`TF2-AG-I-501` — Extract shared `parseOrRecoverServerModelJsonObject` and provider dispatch helpers**
  - **Evidence**: `src/server/ai-provider-transport.ts` L894–994 and L995–1250.
  - **Opportunity**: Provider-specific request/response shaping (Gemini, Claude, OpenAI) and JSON recovery live in a 1,328-line module. Splitting per-provider adapters behind a uniform interface would improve testability and reduce blast radius.

- **`TF2-AG-I-502` — Centralize model allowlists (`ALLOWED_PROVIDER_MODELS`)**
  - **Evidence**: `src/application/ai-providers.ts` L97–108 hardcodes `ALLOWED_PROVIDER_MODELS` (e.g., `gemini-4-hydrogen`, `gpt-4.1`, `claude-3-7-sonnet-latest`).
  - **Opportunity**: Support environment/config-driven model additions or deprecation metadata without requiring code edits to `ai-providers.ts`.

---

## 4. Category C — New Opportunities (`TF2-AG-N-5xx`)

- **`TF2-AG-N-501` — Distributed/persistent quota backend option for hosted deployments**
  - **Evidence**: `src/server/ai-provider-transport.ts` L327–344.
  - **Opportunity**: Provide a pluggable quota store interface so hosted multi-instance deployments can enforce `acquireTransportQuota` across workers.

- **`TF2-AG-N-502` — Surface `SanitizedProviderStageDiagnostic` in Settings / AI Control Center**
  - **Evidence**: `src/application/ai-providers.ts` L68–77 defines `SanitizedProviderStageDiagnostic` (`stage`, `outcomeClassification`, `durationMs`, `requestByteLength`, `httpStatus`, `errorCode`).
  - **Opportunity**: Expose sanitized stage diagnostics in `AiConnectionSettingsPanel` for self-service troubleshooting of gateway intercepts (`unreachable-gateway-intercept`) and auth failures.

---

## 5. Rejected Options (`TF2-AG-R-5xx`)

- **`TF2-AG-R-501` — Accepting browser-pasted bearer tokens for ChatGPT plan access**
  - **Evidence**: `src/server/ai-provider-transport.ts` L836–837 (`ChatGPT plan OAuth is handled by the local SIWC RAM-session runtime and never accepts a browser-pasted bearer token.`).
  - **Disposition**: Rejected; preserves OAuth/RAM-session isolation.

- **`TF2-AG-R-502` — Treating researcher dispatch consent (`userConsented: true`) as caller authentication**
  - **Evidence**: `src/server/ai-provider-transport.ts` L284–286 (`consent alone is NEVER caller auth`).
  - **Disposition**: Rejected; `verifyAuthorizedExternalCaller` must remain an independent server-side gate.
