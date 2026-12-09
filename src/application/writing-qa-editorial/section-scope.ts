import type { Wp06LiteralRuleProjection } from '@/application/editorial-profiles';
import { turkishSurfaceLowercase } from '@/application/turkish-tokenizer';
import type { ParsedDocument } from '@/domain/document-input';
import type { QaLanguage, QaSectionScope } from '@/domain/writing-qa';
import type { DetectedSectionRange } from './contracts';

export function mapHeadingTextToSectionScope(headingText: string): QaSectionScope {
  const cleaned = turkishSurfaceLowercase(
    headingText
      .trim()
      .replace(/^#+\s*/, '')
      .replace(/^\d+(?:[.)]\d+)*[.)]?\s*/, '')
      .replace(/[:.]+$/, '')
      .trim(),
  );

  if (
    cleaned === 'abstract' ||
    cleaned === 'summary' ||
    cleaned === 'özet' ||
    cleaned === 'ozet'
  ) {
    return 'abstract';
  }
  if (
    cleaned === 'introduction' ||
    cleaned === 'background' ||
    cleaned === 'giriş' ||
    cleaned === 'giris' ||
    cleaned.startsWith('introduction ') ||
    cleaned.startsWith('giriş ')
  ) {
    return 'introduction';
  }
  if (
    cleaned === 'methods' ||
    cleaned === 'method' ||
    cleaned === 'materials and methods' ||
    cleaned === 'methodology' ||
    cleaned === 'statistical methods' ||
    cleaned === 'yöntem' ||
    cleaned === 'yontem' ||
    cleaned === 'yöntemler' ||
    cleaned === 'gereç ve yöntem' ||
    cleaned === 'materyal ve metot' ||
    cleaned.startsWith('methods ') ||
    cleaned.startsWith('yöntem ')
  ) {
    return 'methods';
  }
  if (
    cleaned === 'results' ||
    cleaned === 'findings' ||
    cleaned === 'bulgular' ||
    cleaned === 'sonuçlar ve bulgular' ||
    cleaned.startsWith('results ') ||
    cleaned.startsWith('bulgular ')
  ) {
    return 'results';
  }
  if (
    cleaned === 'discussion' ||
    cleaned === 'tartışma' ||
    cleaned === 'tartisma' ||
    cleaned.startsWith('discussion ') ||
    cleaned.startsWith('tartışma ')
  ) {
    return 'discussion';
  }
  if (
    cleaned === 'conclusion' ||
    cleaned === 'conclusions' ||
    cleaned === 'sonuç' ||
    cleaned === 'sonuc' ||
    cleaned === 'sonuçlar' ||
    cleaned.startsWith('conclusion ') ||
    cleaned.startsWith('sonuç ')
  ) {
    return 'conclusion';
  }
  if (
    cleaned === 'acknowledgments' ||
    cleaned === 'acknowledgements' ||
    cleaned === 'teşekkür' ||
    cleaned === 'tesekkur'
  ) {
    return 'acknowledgments';
  }
  if (
    cleaned === 'references' ||
    cleaned === 'bibliography' ||
    cleaned === 'kaynaklar' ||
    cleaned === 'kaynakça'
  ) {
    return 'references';
  }
  if (cleaned === 'title' || cleaned === 'başlık') {
    return 'title';
  }
  return 'unknown';
}

export function segmentMarkdownByHeadings(
  text: string,
  parsedDocument: ParsedDocument,
): readonly DetectedSectionRange[] {
  if (parsedDocument.format !== 'markdown') {
    return [{ start: 0, end: text.length, section: 'unknown' }];
  }
  const headingSections = parsedDocument.sections.filter((s) => s.kind === 'heading');
  if (headingSections.length === 0) {
    return [{ start: 0, end: text.length, section: 'unknown' }];
  }

  const ranges: DetectedSectionRange[] = [];
  if (headingSections[0].start > 0) {
    ranges.push({
      start: 0,
      end: headingSections[0].start,
      section: 'unknown',
    });
  }

  for (let i = 0; i < headingSections.length; i += 1) {
    const h = headingSections[i];
    const nextStart =
      i + 1 < headingSections.length ? headingSections[i + 1].start : text.length;
    const rawHeading = text.slice(h.start, h.end);
    const sectionScope = mapHeadingTextToSectionScope(rawHeading);
    ranges.push({
      start: h.start,
      end: nextStart,
      section: sectionScope,
    });
  }

  return ranges;
}

export function findSectionForOffset(
  offset: number,
  ranges: readonly DetectedSectionRange[],
  fallback: QaSectionScope,
): QaSectionScope {
  for (const r of ranges) {
    if (offset >= r.start && offset < r.end) {
      return r.section;
    }
  }
  return fallback;
}

export function mapPhraseSectionToQaScope(section: string): QaSectionScope {
  if (section === 'general') return 'all';
  const allowed: ReadonlySet<string> = new Set([
    'all',
    'title',
    'abstract',
    'introduction',
    'methods',
    'results',
    'discussion',
    'conclusion',
    'acknowledgments',
    'references',
    'unknown',
  ]);
  return allowed.has(section) ? (section as QaSectionScope) : 'all';
}

export function ruleMatchesLanguage(ruleLang: string, declaredLanguage: QaLanguage): boolean {
  if (ruleLang === 'shared') return true;
  if (declaredLanguage === 'undetermined') return false;
  return ruleLang === declaredLanguage;
}

export function ruleMatchesSection(ruleScope: string, declaredSection: QaSectionScope): boolean {
  if (ruleScope === 'all') return true;
  if (declaredSection === 'unknown' || declaredSection === 'all') return false;
  return ruleScope === declaredSection;
}

export interface PartitionedEditorialScope {
  readonly isWholeManuscriptMarkdown: boolean;
  readonly sectionRanges: readonly DetectedSectionRange[];
  readonly applicableRules: readonly Wp06LiteralRuleProjection[];
  readonly appliedRuleCount: number;
  readonly skippedRuleCount: number;
}

export function partitionEditorialRulesForScope(
  literalRules: readonly Wp06LiteralRuleProjection[],
  text: string,
  parsedDocument: ParsedDocument,
  language: QaLanguage,
  section: QaSectionScope,
): PartitionedEditorialScope {
  const isWholeManuscriptMarkdown =
    section === 'all' && parsedDocument.format === 'markdown';
  const sectionRanges = isWholeManuscriptMarkdown
    ? segmentMarkdownByHeadings(text, parsedDocument)
    : [{ start: 0, end: text.length, section }];
  const detectedSectionsInDoc = new Set<QaSectionScope>(
    sectionRanges.map((r) => r.section).filter((s) => s !== 'unknown' && s !== 'all'),
  );

  const applicableRules: Wp06LiteralRuleProjection[] = [];
  let skippedRuleCount = 0;

  for (const rule of literalRules) {
    if (!ruleMatchesLanguage(rule.language, language)) {
      skippedRuleCount += 1;
      continue;
    }
    if (isWholeManuscriptMarkdown) {
      if (rule.scopeSection === 'all') {
        applicableRules.push(rule);
      } else if (detectedSectionsInDoc.has(rule.scopeSection as QaSectionScope)) {
        applicableRules.push(rule);
      } else {
        skippedRuleCount += 1;
      }
    } else if (ruleMatchesSection(rule.scopeSection, section)) {
      applicableRules.push(rule);
    } else {
      skippedRuleCount += 1;
    }
  }

  return {
    isWholeManuscriptMarkdown,
    sectionRanges,
    applicableRules,
    appliedRuleCount: applicableRules.length,
    skippedRuleCount,
  };
}
