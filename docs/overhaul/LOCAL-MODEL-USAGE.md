# TermForge Local Model Directory & Loopback Usage

## Supported Host & Launch Command

Local filesystem model detection and reuse run **only** when TermForge is explicitly launched on the loopback interface (`127.0.0.1`):

```bash
node scripts/local-model-dev.mjs
```

Optional flags and environment variables:

- `--port <port>` / `-p <port>` / `PORT=<port>` (default `3000`): binds `http://127.0.0.1:<port>` and enforces matching `Host` and `Origin` headers.
- `TERMFORGE_LOCAL_MODEL_DIR=/absolute/path/to/embeddinggemma-2-onnx` (or `--model-dir /absolute/path`): explicitly specifies a read-only compatible ONNX Q4 directory.

Hosted builds and default `npm run dev` / `npm run start` (`0.0.0.0`) keep local filesystem model endpoints disabled fail-closed and use origin-scoped Browser Cache Storage directly without probing `127.0.0.1` or `localhost`.

## Source Resolution Priority (Read-Only User Directories)

When running via `scripts/local-model-dev.mjs`, TermForge resolves `onnx-community/embeddinggemma-2-ONNX` (`daa72c51243991dfcaf9f9137d2c573d8f7790c0`, Q4 text-only, 9 pinned files = `206,729,315` bytes) in order:

1. **`TERMFORGE_LOCAL_MODEL_DIR`** (configured read-only directory)
2. **`~/embeddinggemma-2-onnx`** (portable home directory resolution, read-only)
3. **App-owned revision cache directory** (`~/Library/Caches/TermForge/local-models/...` on macOS, `%LOCALAPPDATA%\TermForge\local-models\...` on Windows, `$XDG_CACHE_HOME/termforge/local-models/...` on Linux)
4. **Origin-scoped Browser Cache Storage** (fallback when no complete local directory is available)

User-supplied and shared folders (`TERMFORGE_LOCAL_MODEL_DIR` and `~/embeddinggemma-2-onnx`) are strictly read-only. TermForge never writes, repairs, or deletes them, and never inspects or modifies VIP's `~/embeddinggemma-2` SafeTensors folder. Extra non-manifest files (such as a separate `LICENSE` file) are ignored cleanly.

## Explicit Installation & Cleanup Scope

- When no complete local directory or browser cache exists, nothing is downloaded automatically.
- **Install to browser cache** stores verified assets only under TermForge's origin-scoped Cache Storage namespace (`termforge-local-model-*`). Removing browser cache never deletes local disk files.
- **Install to app disk cache** (loopback mode only) downloads verified pinned assets via HTTPS Hub/CDN into staged files inside the app-owned revision cache directory, checks size + SHA-256 + Git blob SHA-1, and moves them atomically. Only that app-owned revision directory can be repaired or removed after explicit confirmation.
- Until FC-B05 lands, verified assets report **`Files installed · inference not yet available`**; deterministic lexical similarity remains available offline.
