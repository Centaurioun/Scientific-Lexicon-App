import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';

interface ScopePlan {
  readonly totalEligibleGroups: number;
  readonly packets: readonly unknown[];
  readonly totalByteLength: number;
}

function render(locale: UiLocale, key: UiMessageKey, params: Readonly<Record<string, string>>): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : match);
}

/** Absent plan/context is not a calculated zero. This is display only, never consent authority. */
export function presentAiScopePreview(locale: UiLocale, plan: ScopePlan | null, contextCount: number | null, provider: string) {
  const unknown = translate(locale, 'closure26.ai.unknown');
  const values = plan ? { groups: String(plan.totalEligibleGroups), packets: String(plan.packets.length), size: (plan.totalByteLength / 1024).toFixed(1), provider } : null;
  return {
    planKnown: values !== null,
    contextKnown: contextCount !== null,
    groups: values ? render(locale, 'closure26.ai.groups', values) : unknown,
    lexicon: contextCount !== null ? render(locale, 'closure26.ai.lexicon', { count: String(contextCount) }) : unknown,
    consent: values ? render(locale, 'closure26.ai.consent', values) : translate(locale, 'closure26.ai.consentPending'),
    send: values ? render(locale, 'closure26.ai.send', values) : translate(locale, 'closure26.ai.sendUnknown'),
  };
}
