import type { DiscoverAiLexiconContextRetrievalSummary } from '@/application/discover-ai-review';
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

function presentAiContextFallback(locale: UiLocale, reason: string): string {
  if (/^Document scope taskProfile "[^"]*" is not "retrieval-document"; using exact\/lexical retrieval\.$/.test(reason)) return translate(locale, 'audit28.ai.documentTask');
  if (/^Document scope generation "[^"]*" does not match active generation "[^"]*"; using exact\/lexical retrieval\.$/.test(reason)) return translate(locale, 'audit28.ai.generation');
  if (/^Query vector taskProfile "[^"]*" is not "retrieval-query"; dense vector ignored\.$/.test(reason)) return translate(locale, 'audit28.ai.queryTask');
  if (/^Query vector backend\/space "[^"]*" does not match document scope "[^"]*"; dense vector ignored\.$/.test(reason) ||
      reason === 'Query vector space is incompatible with document scope; dense vector ignored.') return translate(locale, 'audit28.ai.space');
  return translate(locale, 'audit28.ai.fallback');
}

export function presentAiContextSummary(locale: UiLocale, ctx: DiscoverAiLexiconContextRetrievalSummary, packet: number, totalPackets: number): string {
  const values = {
    packet: String(packet), totalPackets: String(totalPackets), attached: String(ctx.attachedConceptCount),
    eligible: String(ctx.totalEligibleActiveConcepts), direct: String(ctx.directMatchedConceptCount),
    exact: String(ctx.exactSurfaceMatchedConceptCount), dense: String(ctx.denseIndexedConceptCount),
    vectors: String(ctx.queryVectorsUsedCount),
    omitted: ctx.unprocessedOrOmittedConceptCount > 0 ? render(locale, 'audit28.ai.omitted', { count: String(ctx.unprocessedOrOmittedConceptCount) }) : '',
    fallback: ctx.fallbackReason ? '; ' + presentAiContextFallback(locale, ctx.fallbackReason) : '',
  };
  return render(locale, ctx.mode === 'hybrid-rrf' ? 'audit28.ai.contextHybrid' : 'audit28.ai.contextLexical', values);
}

/** Present the warning without replacing the canonical string used by approval state. */
export function presentAiPartialCoverageWarning(locale: UiLocale, warning: string): string {
  if (locale === 'en') return warning;
  const m = /^Partial review coverage: (\d+) of (\d+) candidate groups were reviewed \((\d+) pending, (\d+) failed, (\d+) cancelled\)\.$/.exec(warning);
  return m ? render(locale, 'audit28.ai.partial', { reviewed: m[1], total: m[2], pending: m[3], failed: m[4], cancelled: m[5] }) : warning;
}
