# TermForge provider-neutral AI integration contract

Status: P0 implementation contract, 2026-12-07. This document describes the connection boundary available to later Google AI Studio implementation blocks. It does not authorize G01–G05 work.

## Contract

Provider integrations expose these concepts independently. Consumers must not infer one from another.

| Field | Required meaning |
| --- | --- |
| `providerId` | Stable provider namespace, such as `chatgpt-siwc`, `gemini`, or `claude`. |
| `connectionMode` | Explicit mechanism: `chatgpt-plan`, `provider-api-key`, `managed-provider-key`, or `offline`. |
| `environment` | `local-loopback`, `hosted`, or `unknown`; local OAuth capability is not assumed in hosted mode. |
| `authenticated` | A validated provider identity/session exists. It does not prove plan entitlement or model reachability. |
| `usageEntitlement` | `granted`, `not-granted`, or `unknown`, derived from provider evidence such as granted scopes. |
| `billingClass` | `subscription-allowance`, `api-billed`, `managed-api-quota`, `free-local`, or `unknown`. Never silently switch classes. |
| `models` | Current account/environment catalogue, each with provider model ID and display name. Do not substitute a static list for a live catalogue where the provider offers one. |
| `reasoningOptions` | Exact provider/model-supported choices, or `unknown`/empty where the provider does not expose authoritative capability data. Do not infer reasoning levels from model names. |
| `reachable` | A completed provider call using the selected connection and model. Configuration or sign-in alone is not reachability. |
| `lastVerifiedAt` | Timestamp and evidence kind (`configuration`, `identity`, `catalogue`, `inference`), never a single ambiguous “connected” flag. |

## Security and lifecycle requirements

- Provider credentials remain server-side. ChatGPT SIWC tokens are process-RAM-only in the local server; only the minimum private registration/account metadata is persisted outside the repository.
- Local runtime readiness and permission to register are separate states. SIWC registration remains disabled unless the local loopback runtime is active and `TERMFORGE_LOCAL_SIWC_ELIGIBILITY_CONFIRMED=true` is explicitly set after verifying the current official local-app eligibility requirements for this TermForge use. Account entitlement is checked separately after sign-in.
- Ordinary disconnect clears the active SIWC session but retains the approved minimal registration metadata. To forget a saved registration, use the local AI Control Center's “Forget saved account on this device” action. If TermForge cannot start, stop it and remove `~/.config/termforge/siwc-registrations.json` (for example, `rm -f ~/.config/termforge/siwc-registrations.json` on macOS/Linux). Forgetting an active account clears its in-memory session and aborts its work, then attempts provider revocation before deleting the registration; report revocation uncertainty honestly. Forgetting a different account with a pending sign-in cancels that attempt while preserving the active account session.
- Browser clients receive status and model catalogue data, never bearer credentials, refresh tokens, ID tokens, client secrets, or raw provider errors containing credential material.
- Local SIWC requires the explicit `dev:local` loopback runtime, exact same-origin controls, the official `127.0.0.1` callback, PKCE/state/nonce, validated token claims, and account-scoped model discovery.
- The browser must request plan permission explicitly. Missing `chatgpt.tokens.use.direct`, expiry, model denial, interruption, a 429, and incomplete streams remain distinct states.
- SIWC Responses requests use the public `/v1/responses` endpoint, `store:false`, `stream:true`, bounded request/response sizes, and no automatic retries. Partial output is discarded unless a terminal `response.completed` arrives.
- A connected SIWC session selects the subscription-allowance path. It must never fall back to an API key after a permission, rate, model, or transport failure. API-key execution is separately identified as API-billed.
- Each plan-mode consent is bound to the selected account reference and credential epoch. Discover and Writing QA send the expected identity in `x-termforge-chatgpt-account-ref` and `x-termforge-chatgpt-credential-epoch`; the server checks it against the active local session before dispatch, after credential refresh, and before publishing a result. A mismatch is rejected and requires renewed consent. Local plan status and API-key provider status are loaded independently.
- The Gemini API key supplied by AI Studio is managed API access and may consume the app owner's Gemini quota. It is not Gemini consumer-account authentication and does not authorize callers.
- All external AI routes continue requiring the existing explicit TermForge caller authorization (`TERMFORGE_EXTERNAL_AI_ENABLED=true` and the matching `TERMFORGE_AI_ACCESS_TOKEN`). Provider credential presence does not open caller authorization.
- For every future inference, preserve explicit user consent, reviewed payload/digest, bounded inputs, cancellation, stale-session checks, and sanitized errors. Do not add Lexicon writes or shared workflow orchestration through this contract.

## P0 evidence boundary

The P0 source implements status, authentication lifecycle, account model discovery, model selection, synthetic connection test, and the existing Discover ChatGPT route for a selected local plan session. Automated synthetic tests can establish protocol and security behavior only. They do not establish real account authorization, plan entitlement, current catalogue, hosted compatibility, or production availability.

The SIWC model catalogue currently supplies listed model IDs and display names. It does not provide a validated per-model reasoning-options catalogue in the integration implemented here; consumers must expose reasoning choices as unknown/unavailable until an authoritative provider response supports them.
