#!/bin/zsh
# Reopen this checkout's existing production build on the same browser origin.
set -eu
cd "${0:A:h:h}"
if [[ -x /opt/homebrew/opt/node@24/bin/node ]]; then
  export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
fi
if [[ ! -x node_modules/.bin/next || ! -s .next/BUILD_ID ]] || ! command -v node >/dev/null; then
  print -u2 'TermForge için kurulu Node.js ve yerel derleme gerekli. README.md dosyasındaki geliştirme adımlarını izleyin.'
  exit 1
fi
export NEXT_TELEMETRY_DISABLED=1
print 'TermForge açıldığında tarayıcıda http://127.0.0.1:3379/extraction adresine gidin.'
print 'Yalnızca örnek veri kullanın. Durdurmak için bu pencerede Ctrl+C tuşlarına basın.'
exec ./node_modules/.bin/next start --hostname 127.0.0.1 --port 3379
