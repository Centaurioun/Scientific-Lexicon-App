import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';

const FIXED = ["aiReview.notice.build","aiReview.notice.semantic","aiReview.notice.local","aiReview.notice.consent","aiReview.notice.controllerConsent","aiReview.notice.stalePlan","aiReview.notice.caller","aiReview.notice.controllerCaller","aiReview.notice.siwc","aiReview.notice.openai","aiReview.notice.staleResult","aiReview.notice.cancel","aiReview.notice.cancelPacket","aiReview.notice.paste","aiReview.notice.noSelected","aiReview.notice.jsonSyntax","aiReview.notice.jsonObject","aiReview.notice.missingGroups","aiReview.notice.nonJson"] as const;
const NUMERIC = ["aiReview.notice.prepared","aiReview.notice.localComplete","aiReview.notice.exported","aiReview.notice.copied","aiReview.notice.imported","aiReview.notice.importedOmitted","aiReview.notice.routed","aiReview.notice.completed","aiReview.notice.partial","aiReview.notice.omitted","aiReview.notice.size"] as const;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function compile(key: UiMessageKey) {
  const template = translate('en', key);
  const names: string[] = [];
  let pattern = '^', offset = 0;
  for (const match of template.matchAll(/\{([A-Za-z]+)\}/g)) {
    pattern += escapeRegex(template.slice(offset, match.index!)) + '([0-9]+)';
    names.push(match[1]);
    offset = match.index! + match[0].length;
  }
  return { key, names, regex: new RegExp(pattern + escapeRegex(template.slice(offset)) + '$') };
}
const TEMPLATES = NUMERIC.map(compile);

/** UI-owned notices only. Never apply this to provider recommendations, user text, or exported packets. */
export function presentDiscoverReviewNotice(locale: UiLocale, message: string, context: 'status' | 'error' | 'packet'): string {
  const fixed = FIXED.find(key => translate('en', key) === message);
  if (fixed) return translate(locale, fixed);
  for (const { key, names, regex } of TEMPLATES) {
    const match = regex.exec(message);
    if (match) return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (_, name: string) => match[names.indexOf(name) + 1] ?? '');
  }
  const failed = /^Packet ([0-9]+) of ([0-9]+) failed: /.exec(message);
  if (failed) {
    if (message.includes('Settings > Secrets')) {
      return locale === 'tr'
        ? `${failed[2]} paketin ${failed[1]}. paketi başarısız oldu: sunucu GEMINI_API_KEY anahtarı henüz bağlanmadı. Settings > Secrets panelinden Gemini API anahtarınızı kontrol edin.`
        : `Packet ${failed[1]} of ${failed[2]} failed: server-side GEMINI_API_KEY is not configured. Check your Gemini API key in the Settings > Secrets panel.`;
    }
    return translate(locale, 'aiReview.notice.packetFailed').replace('{packet}', failed[1]!).replace('{total}', failed[2]!);
  }
  const rejected = /^Packet ([0-9]+) response rejected: /.exec(message);
  if (rejected) return translate(locale, 'aiReview.notice.packetRejected').replace('{packet}', rejected[1]!);
  if (message.startsWith('Unsupported schemaVersion "')) return translate(locale, 'aiReview.notice.schema');
  if (message.startsWith('Stale or mismatched packetDigest:')) return translate(locale, 'aiReview.notice.digest');
  if (message.startsWith('Stale library snapshot:')) return translate(locale, 'aiReview.notice.snapshot');
  return translate(locale, context === 'status' ? 'aiReview.notice.statusFallback' : context === 'packet' ? 'aiReview.notice.packetError' : 'aiReview.notice.errorFallback');
}
