import { canonicalJson } from '@/domain/changes';
import {
  TURKISH_LIMITS,
  TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE,
  TURKISH_REPORT_FORMAT,
  type TurkishAnalysisResult,
} from '@/domain/turkish-analysis';

export type TurkishExportFormat = 'json' | 'csv' | 'markdown' | 'txt';

export interface ExportTurkishAnalysisInput {
  readonly result: TurkishAnalysisResult;
  readonly format: TurkishExportFormat;
  readonly includeExcerpts: boolean;
  readonly syntheticExcerptConsent: boolean;
  readonly rawText: string;
  readonly exportedAt?: string;
}

export interface ExportedTurkishReport {
  readonly format: TurkishExportFormat;
  readonly mimeType: string;
  readonly filename: string;
  readonly content: string;
  readonly byteLength: number;
}

const FORMULA_TRIGGER_RE = /^[ \t\r\n]*[=+\-@\t\r\n]/;

export function escapeTurkishCsvCell(raw: string): string {
  const safe = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildExcerpt(text: string, start: number, end: number): string {
  const ctx = TURKISH_LIMITS.maxExcerptContextChars;
  const from = Math.max(0, start - ctx);
  const to = Math.min(text.length, end + ctx);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return `${prefix}${text.slice(from, to).replace(/\s+/g, ' ')}${suffix}`;
}

export function exportTurkishAnalysisReport(
  input: ExportTurkishAnalysisInput,
): ExportedTurkishReport {
  if (input.result.incomplete) {
    throw new Error(
      `Eksik (incomplete) analiz raporu dışa aktarılamaz (${input.result.incompleteReason ?? 'üst sınır aşıldı'}). Metni küçültün veya sınırı artırıp yeniden analiz edin.`,
    );
  }
  if (input.includeExcerpts && !input.syntheticExcerptConsent) {
    throw new Error(
      'Rapor içerisine sınırlı bağlam kesitleri eklemek için açık sentetik veri onayı gereklidir.',
    );
  }

  const exportedAt = input.exportedAt ?? new Date().toISOString();
  const stamp = exportedAt.replace(/[:.]/g, '-');

  if (input.format === 'json') {
    const exactRows = input.result.exactMatches.map((m) => ({
      ...m,
      ...(input.includeExcerpts ? { excerpt: buildExcerpt(input.rawText, m.start, m.end) } : {}),
    }));
    const morphRows = input.result.morphologyHypotheses.map((h) => ({
      ...h,
      ...(input.includeExcerpts ? { excerpt: buildExcerpt(input.rawText, h.start, h.end) } : {}),
    }));
    const unknownRows = input.result.unknownCandidates.map((u) => ({
      ...u,
      ...(input.includeExcerpts ? { excerpt: buildExcerpt(input.rawText, u.start, u.end) } : {}),
    }));

    const payload = {
      format: TURKISH_REPORT_FORMAT,
      version: input.result.schemaVersion,
      advisoryOnly: true,
      syntheticOnly: true,
      includeExcerpts: input.includeExcerpts,
      exportedAt,
      noAccuracyClaimDisclosure: TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE,
      incompatibilityNotice:
        'Yalnızca WP07 Türkçe/Karma danışma raporudur. Kanonik TermForge yedekleri veya WP05 taşınabilir dosyaları ile uyumlu değildir.',
      metadata: {
        engineVersion: input.result.engineVersion,
        parserVersion: input.result.parserVersion,
        matcherVersion: input.result.matcherVersion,
        morphologyPolicyVersion: input.result.morphologyPolicyVersion,
        discoveryPolicyVersion: input.result.discoveryPolicyVersion,
        analyzedAt: input.result.analyzedAt,
        mode: input.result.mode,
        format: input.result.format,
        libraryRevision: input.result.libraryRevision,
        selectedExpressionCount: input.result.selectedExpressionCount,
        excludedExpressionCount: input.result.excludedExpressionCount,
        inputDigest: input.result.inputDigest,
      },
      coverage: input.result.coverage,
      unsupportedNotices: input.result.unsupportedNotices,
      limitations: input.result.limitations,
      exactMatches: exactRows,
      morphologyHypotheses: morphRows,
      unknownCandidates: unknownRows,
      scopedGlossary: input.result.scopedGlossary,
    };

    const content = canonicalJson(payload);
    return {
      format: 'json',
      mimeType: 'application/json;charset=utf-8',
      filename: `termforge-turkish-report-${stamp}.json`,
      content,
      byteLength: new TextEncoder().encode(content).byteLength,
    };
  }

  if (input.format === 'csv') {
    const header = [
      'kind',
      'spanKey',
      'start',
      'end',
      'observedSurface',
      'occurrenceCountInDoc',
      'ambiguous',
      'protectedByAssertion',
      'rationale',
      ...(input.includeExcerpts ? ['excerpt'] : []),
    ];
    const lines = [header.join(',')];
    for (const item of input.result.combinedSpans) {
      const cells = [
        item.primaryKind,
        item.spanKey,
        String(item.start),
        String(item.end),
        item.surface,
        String(item.occurrenceCountInDoc),
        item.ambiguous ? 'true' : 'false',
        item.protectedByAssertion ? 'true' : 'false',
        item.rationale,
        ...(input.includeExcerpts ? [buildExcerpt(input.rawText, item.start, item.end)] : []),
      ];
      lines.push(cells.map(escapeTurkishCsvCell).join(','));
    }
    const content = `${lines.join('\r\n')}\r\n`;
    return {
      format: 'csv',
      mimeType: 'text/csv;charset=utf-8',
      filename: `termforge-turkish-report-${stamp}.csv`,
      content,
      byteLength: new TextEncoder().encode(content).byteLength,
    };
  }

  if (input.format === 'txt') {
    const lines = [
      `TermForge WP07 Türkçe/Karma Analiz Raporu (${exportedAt})`,
      TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE,
      `Kapsam: mod=${input.result.mode}, format=${input.result.format}, Rev=${input.result.libraryRevision ?? 'Yok'}, Özet=${input.result.inputDigest}`,
      '',
      'kind\tstart\tend\tsurface\toccurrences\tambiguous\trationale',
      ...input.result.combinedSpans.map((item) => {
        const base = [
          item.primaryKind,
          String(item.start),
          String(item.end),
          item.surface.replace(/[\t\r\n]/g, ' '),
          String(item.occurrenceCountInDoc),
          item.ambiguous ? 'evet' : 'hayır',
          item.rationale.replace(/[\t\r\n]/g, ' '),
        ];
        if (input.includeExcerpts) {
          base.push(buildExcerpt(input.rawText, item.start, item.end));
        }
        return base.join('\t');
      }),
    ];
    const content = `${lines.join('\n')}\n`;
    return {
      format: 'txt',
      mimeType: 'text/plain;charset=utf-8',
      filename: `termforge-turkish-report-${stamp}.txt`,
      content,
      byteLength: new TextEncoder().encode(content).byteLength,
    };
  }

  // Markdown
  const mdLines = [
    '# TermForge Türkçe ve Karma Terim Analiz Raporu (Danışma)',
    '',
    `> ${TURKISH_NO_ACCURACY_CLAIM_DISCLOSURE}`,
    '',
    `- **Dışa Aktarım:** ${exportedAt}`,
    `- **Mod / Biçim:** ${input.result.mode} / ${input.result.format}`,
    `- **Kanonik Kütüphane Revizyonu:** ${input.result.libraryRevision ?? 'Yok'}`,
    `- **Biçimbilim / Keşif Politikaları:** \`${input.result.morphologyPolicyVersion}\` · \`${input.result.discoveryPolicyVersion}\``,
    `- **Girdi Özeti (SHA-256):** \`${input.result.inputDigest}\``,
    `- **Bağlam Kesitleri:** ${input.includeExcerpts ? 'Evet (açık sentetik onayı ile)' : 'Hayır (yalnızca gözlenen yüzeyler ve gerekçe)'}`,
    '',
    '## Aşama Kapsamı',
    '',
    '| Aşama | Durum | Öğe | Özet |',
    '| --- | --- | ---: | --- |',
    ...input.result.coverage.map(
      (c) => `| \`${c.stage}\` | ${c.status} | ${c.itemCount} | ${c.summary.replace(/\|/g, '\\|')} |`,
    ),
    '',
    `## Birleştirilmiş Gözlemler (${input.result.combinedSpans.length})`,
    '',
    ...input.result.combinedSpans.map((item) => {
      const linesOut = [
        `- **[\`${item.primaryKind}\`]** \`${item.surface.replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ')}\` ([${item.start}, ${item.end})${item.ambiguous ? ' · BELİRSİZ' : ''}${item.protectedByAssertion ? ' · KORUMALI' : ''})`,
        `  - Gerekçe: ${item.rationale.replace(/[\r\n]+/g, ' ')}`,
      ];
      if (input.includeExcerpts) {
        linesOut.push(`  - Kesit: "${buildExcerpt(input.rawText, item.start, item.end)}"`);
      }
      return linesOut.join('\n');
    }),
    '',
    '## Sınırlamalar',
    '',
    ...input.result.limitations.map((l) => `- ${l}`),
    '',
  ];
  const content = mdLines.join('\n');
  return {
    format: 'markdown',
    mimeType: 'text/markdown;charset=utf-8',
    filename: `termforge-turkish-report-${stamp}.md`,
    content,
    byteLength: new TextEncoder().encode(content).byteLength,
  };
}
