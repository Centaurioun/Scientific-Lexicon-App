# TermForge local model and AI connections, 2027-01-01

Local follow-up to [the previous verification](TERMFORGE-LOCAL-2027-01-01.md) on `codex/termforge-completion-20270101`, based on `a25af7f4139b5210ae5e411391f9ad6d74bdb27f`. No push, shared draft update, hosted run or deployment. Synthetic examples only.

## Running the local model

On macOS, stop the existing preview with Ctrl+C and open [TermForge-Yerel-Model.command](../../scripts/TermForge-Yerel-Model.command). The launcher reuses the installed dependencies and binds to loopback. It uses `TERMFORGE_LOCAL_MODEL_DIR` if configured or the existing `~/embeddinggemma-2-onnx` directory. It installs and downloads nothing. Keep the Terminal window open and visit [local model settings](http://127.0.0.1:3379/settings?section=local-model-settings) using the same browser profile. Load and test the model, then unload it. Stop the server with Ctrl+C. The production preview has no development model bridge.

## WASM result

Chromium 159 without WebGPU reproduced ONNX Runtime error 9 on `GatherBlockQuantized(1)`. The [WASM compatibility code](../../src/features/local-model/wasm-q4-graph.ts) now replaces that operation in memory only after verification of the pinned graph and its expected layout. It gathers the required rows before dequantization. External weights, on-disk assets and the WebGPU graph are unchanged. In-flight loads are isolated across device retries and cancellation. [Graph tests](../../tests/unit/wasm-q4-graph.test.ts) execute synthetic data through the actual runtime. [Load tests](../../tests/unit/fc05-local-embedding-inference.test.ts) cover overlapping attempts.

The local browser comparison used model revision `daa72c51243991dfcaf9f9137d2c573d8f7790c0`. All nine files totaling 206,729,315 bytes verified before and after the run. Twelve synthetic inputs covered similarity, query retrieval, document retrieval and clustering. Each backend produced 768-dimensional unit vectors and unloaded successfully. The model probes blocked unrelated local provider status requests and observed zero external requests.

| Measurement | Result |
| --- | --- |
| Chrome 158, WebGPU diagnostic pair | 143 ms inference, pair cosine 0.9301486589 |
| Chromium 159, WASM diagnostic pair | 492 ms inference, pair cosine 0.9301486290 |
| Minimum cosine between corresponding vectors | 0.9999999999989039 |
| Largest absolute component difference | 1.8973678633793511e-7 |

The measurements above precede the final connection UI edits. The local model code remained unchanged afterward. The comparison JSON SHA-256 was `5f3acfe6a0c6966f0205799e92e5155a604f47bd4f2b7ab67aa737ba9afc6fc8`. Timing depends on the machine and these measurements do not establish scientific accuracy.

## Provider scope

Unauthenticated HTTPS requests used no manuscript, test prompt, provider API key or account login. The OpenAI discovery document returned HTTP 200. The OpenAI and Anthropic model lists each returned HTTP 401. Google's model list returned HTTP 403. These observations establish network response only. TermForge reported no authenticated ChatGPT session and no configured provider keys. The owner deferred sign-in. Authenticated inference, model entitlements and billing remain unverified.

The separately billed API defaults in [the provider catalog](../../src/application/ai-providers.ts) and [environment template](../../.env.example) follow the provider migration notices for [Google Gemini](https://aistudio.google.com/docs/deprecations), [OpenAI](https://developers.openai.com/api/docs/deprecations) and [Claude](https://platform.claude.com/docs/en/about-claude/model-deprecations). Explicit invalid configuration blocks invocation. [ChatGPT plan models](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference) come from the account catalog. The plan and API modes remain separate. Remote embeddings remain disabled.

The four review surfaces check caller authorization separately from provider configuration. The connection card reports a successful test only for a matching synthetic marker and current account model. Browser fixtures exercise consent changes, missing credentials, stale redirects and session expiry. Intercepted requests provide no evidence of live generation.

## Local checks

Node 24.22.1 passed all four dependency checks and TypeScript. Vitest passed 807 tests in 143 files with three workers. Next.js 16.4.6 built 17 static pages plus the dynamic routes without the prior broad filesystem tracing warning. Three production checks passed in Chromium, covering restart and restore plus 5,000 and 10,000 synthetic spans.

The dependency lock SHA-256 stayed `9b0a6e48f5447d363465f85dcd547da8c6bbfec05e9a75d3866d654ecb4d881a`. No real-data, scientific-quality or release approval changed.

The full production browser run passed 181 of 183 cases. Both timeouts followed an early Escape in Settings. The global search dialog deferred focus by one animation frame, leaving the trigger in control of the keyboard. A [mount-time focus regression](../../tests/e2e/fc07-global-search.spec.ts) failed against that build. The [dialog](../../src/features/global-search/GlobalSearchDialog.tsx) now focuses the input as it mounts. TypeScript and the production build passed again. Both Settings files and global search passed twice against the rebuilt application, 10 of 10 executions with no skips or retries. The full suite and model comparison were not repeated after this focus-only change.

Final local Git trees for the rebuilt application are `8585300459be89ede01bd0d999f742397038449f` for src, `87bcde72b2d66d9aacd3c6bd5bf404a2a9d466f3` for tests and `4ae66ecd01513605a15fb37b7de6bd3abebc8c52` for scripts.
