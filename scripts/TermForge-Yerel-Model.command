#!/bin/zsh
# Explicit opt-in to the existing loopback-only development model bridge.
set -eu
cd "${0:A:h:h}"
if [[ -x /opt/homebrew/opt/node@24/bin/node ]]; then
  export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
fi
if [[ ! -x node_modules/.bin/next ]] || ! command -v node >/dev/null; then
  print -u2 'Node.js ve yerel bağımlılıklar gerekli. README.md dosyasındaki geliştirme adımlarını izleyin.'
  exit 1
fi
if /usr/sbin/lsof -nP -iTCP:3379 -sTCP:LISTEN -t >/dev/null 2>&1; then
  print -u2 '3379 numaralı bağlantı noktası kullanımda. Açık TermForge sunucusunu kendi penceresinde Ctrl+C ile durdurup yeniden deneyin.'
  exit 1
fi
if [[ -z "${TERMFORGE_LOCAL_MODEL_DIR:-}" && -d "$HOME/embeddinggemma-2-onnx" ]]; then
  export TERMFORGE_LOCAL_MODEL_DIR="$HOME/embeddinggemma-2-onnx"
fi
export NEXT_TELEMETRY_DISABLED=1
print 'TermForge yerel model ayarları için http://127.0.0.1:3379/settings?section=local-model-settings adresini açın.'
print 'Modeli yüklemek ve sınamak için ayarlardaki düğmeyi kullanın. ChatGPT oturumu isteğe bağlıdır.'
print 'Yalnızca örnek veri kullanın. Durdurmak için bu pencerede Ctrl+C tuşlarına basın.'
exec node scripts/local-model-dev.mjs --port 3379
