import { canonicalJson } from '@/domain/changes';
import {
  WRITING_QA_LIMITS,
  WRITING_QA_NO_SCORE_DISCLOSURE,
  WRITING_QA_REPORT_FORMAT,
  WRITING_QA_SCHEMA_VERSION,
  type QaAuditResult,
  type QaFinding,
  type QaPairedSegment,
  type QaSpan,
} from '@/domain/writing-qa';

export type WritingQaExportFormat = 'json' | 'markdown' | 'csv';

export interface ExportWritingQaReportInput {
  readonly result: QaAuditResult;
  readonly format: WritingQaExportFormat;
  readonly includeExcerpts: boolean;
  readonly syntheticExcerptConsent: boolean;
  readonly singleText: string | null;
  readonly pairedSegments: readonly QaPairedSegment[];
  readonly exportedAt?: string;
}

export interface ExportedWritingQaReport {
  readonly format: WritingQaExportFormat;
  readonly mimeType: string;
  readonly filename: string;
  readonly content: string;
  readonly byteLength: number;
}

const FORMULA_TRIGGER_RE = /^[ \t\r\n]*[=+\-@\t\r\n]/;

export function escapeCsvCellFormulaSafe(raw: string): string {
  const safe = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildExcerptSnippet(text: string | null | undefined, span: QaSpan | null): string | null {
  if (!text || !span) return null;
  const ctx = WRITING_QA_LIMITS.maxExcerptContextChars;
  const from = Math.max(0, span.start - ctx);
  const to = Math.min(text.length, span.end + ctx);
  const prefix = from > 0 ? '…' : '';
  const suffix = to < text.length ? '…' : '';
  return `${prefix}${text.slice(from, to).replace(/\s+/g, ' ')}${suffix}`;
}

function resolveFindingExcerpts(
  finding: QaFinding,
  singleText: string | null,
  segmentMap: ReadonlyMap<string, QaPairedSegment>,
): { sourceExcerpt: string | null; targetExcerpt: string | null } {
  if (finding.segmentId) {
    const seg = segmentMap.get(finding.segmentId);
    return {
      sourceExcerpt: buildExcerptSnippet(seg?.sourceText, finding.sourceSpan),
      targetExcerpt: buildExcerptSnippet(seg?.targetText, finding.targetSpan),
    };
  }
  return {
    sourceExcerpt: buildExcerptSnippet(singleText, finding.sourceSpan),
    targetExcerpt: null,
  };
}

export function exportWritingQaReport(
  input: ExportWritingQaReportInput,
): ExportedWritingQaReport {
  if (input.result.incomplete) {
    throw new Error(
      `Cannot export an incomplete QA audit report (${input.result.incompleteReason ?? 'finding budget or scan cap reached'}). Reduce input scope or raise the finding budget and re-run first.`,
    );
  }
  if (input.includeExcerpts && !input.syntheticExcerptConsent) {
    throw new Error(
      'Including bounded context excerpts in a QA report requires explicit synthetic-only excerpt consent.',
    );
  }

  const exportedAt = input.exportedAt ?? new Date().toISOString();
  const stamp = exportedAt.replace(/[:.]/g, '-');
  const segmentMap = new Map(input.pairedSegments.map((s) => [s.id, s]));

  if (input.format === 'json') {
    const findingRows = input.result.findings.map((f) => {
      const base = {
        key: f.key,
        category: f.category,
        kind: f.kind,
        severity: f.severity,
        side: f.side,
        segmentId: f.segmentId,
        section: f.section,
        sourceSpan: f.sourceSpan,
        targetSpan: f.targetSpan,
        missingSpanReason: f.missingSpanReason,
        observedSurface: f.observedSurface,
        conceptIds: f.conceptIds,
        expressionIds: f.expressionIds,
        ruleIds: f.ruleIds,
        phraseIds: f.phraseIds,
        protectedOverlap: f.protectedOverlap,
        suggestedForm: f.suggestedForm,
        rationale: f.rationale,
      };
      if (!input.includeExcerpts) return base;
      const excerpts = resolveFindingExcerpts(f, input.singleText, segmentMap);
      return {
        ...base,
        sourceExcerpt: excerpts.sourceExcerpt,
        targetExcerpt: excerpts.targetExcerpt,
      };
    });

    const payload = {
      format: WRITING_QA_REPORT_FORMAT,
      version: WRITING_QA_SCHEMA_VERSION,
      advisoryOnly: true,
      syntheticOnly: true,
      includeExcerpts: input.includeExcerpts,
      exportedAt,
      noQualityScoreDisclosure: WRITING_QA_NO_SCORE_DISCLOSURE,
      incompatibilityNotice:
        'Advisory WP06 Writing QA report ONLY. Not compatible with canonical TermForge LibrarySnapshot backups or WP05 Phrasebank portable workspaces.',
      metadata: {
        engineVersion: input.result.engineVersion,
        parserVersion: input.result.parserVersion,
        matcherVersion: input.result.matcherVersion,
        auditedAt: input.result.auditedAt,
        mode: input.result.mode,
        format: input.result.format,
        sourceLanguage: input.result.sourceLanguage,
        targetLanguage: input.result.targetLanguage,
        declaredSection: input.result.declaredSection,
        libraryRevision: input.result.libraryRevision,
        selectedExpressionCount: input.result.selectedExpressionCount,
        excludedExpressionCount: input.result.excludedExpressionCount,
        policyProfileId: input.result.policyProfileId,
        policyWorkspaceRevision: input.result.policyWorkspaceRevision,
        policyDigest: input.result.policyDigest,
        inputDigest: input.result.inputDigest,
        ...(input.result.protectedCoverage ? { protectedCoverage: input.result.protectedCoverage } : {}),
      },
      ...(input.result.protectedCoverage ? { protectedCoverage: input.result.protectedCoverage } : {}),
      coverage: input.result.coverage,
      conflicts: input.result.conflicts,
      limitations: input.result.limitations,
      findings: findingRows,
      scopedGlossary: input.result.scopedGlossary,
    };

    const content = canonicalJson(payload);
    return {
      format: 'json',
      mimeType: 'application/json;charset=utf-8',
      filename: `termforge-writing-qa-report-${stamp}.json`,
      content,
      byteLength: new TextEncoder().encode(content).byteLength,
    };
  }

  if (input.format === 'csv') {
    const header = [
      'key',
      'category',
      'kind',
      'severity',
      'side',
      'segmentId',
      'section',
      'sourceStart',
      'sourceEnd',
      'targetStart',
      'targetEnd',
      'observedSurface',
      'protectedOverlap',
      'suggestedForm',
      'rationale',
      ...(input.includeExcerpts ? ['sourceExcerpt', 'targetExcerpt'] : []),
    ];

    const lines = [header.join(',')];
    for (const f of input.result.findings) {
      const excerpts = input.includeExcerpts
        ? resolveFindingExcerpts(f, input.singleText, segmentMap)
        : null;
      const cells = [
        f.key,
        f.category,
        f.kind,
        f.severity,
        f.side,
        f.segmentId ?? '',
        f.section,
        f.sourceSpan ? String(f.sourceSpan.start) : '',
        f.sourceSpan ? String(f.sourceSpan.end) : '',
        f.targetSpan ? String(f.targetSpan.start) : '',
        f.targetSpan ? String(f.targetSpan.end) : '',
        f.observedSurface,
        f.protectedOverlap ? 'true' : 'false',
        f.suggestedForm ?? '',
        f.rationale,
        ...(excerpts ? [excerpts.sourceExcerpt ?? '', excerpts.targetExcerpt ?? ''] : []),
      ];
      lines.push(cells.map(escapeCsvCellFormulaSafe).join(','));
    }

    const content = `${lines.join('\r\n')}\r\n`;
    return {
      format: 'csv',
      mimeType: 'text/csv;charset=utf-8',
      filename: `termforge-writing-qa-report-${stamp}.csv`,
      content,
      byteLength: new TextEncoder().encode(content).byteLength,
    };
  }

  // Markdown report
  const mdLines: string[] = [
    '# TermForge Scientific Writing QA Advisory Report',
    '',
    `> ${WRITING_QA_NO_SCORE_DISCLOSURE}`,
    '',
    `- **Exported At:** ${exportedAt}`,
    `- **Mode:** ${input.result.mode} (${input.result.format})`,
    `- **Languages:** ${input.result.sourceLanguage}${input.result.targetLanguage ? ` → ${input.result.targetLanguage}` : ''}`,
    `- **Declared Section:** ${input.result.declaredSection}`,
    `- **Canonical Library Revision:** ${input.result.libraryRevision ?? 'None'}`,
    `- **Editorial Policy Profile:** ${input.result.policyProfileId ?? 'None'}`,
    `- **Input Digest (SHA-256):** \`${input.result.inputDigest}\``,
    `- **Context Excerpts Included:** ${input.includeExcerpts ? 'Yes (explicit synthetic consent)' : 'No (metadata & findings only)'}`,
    '',
    '## Check Coverage',
    '',
    '| Check | Status | Findings | Summary |',
    '| --- | --- | ---: | --- |',
    ...input.result.coverage.map(
      (c) => `| \`${c.checkId}\` | ${c.status} | ${c.findingCount} | ${c.summary.replace(/\|/g, '\\|')} |`,
    ),
    '',
    `## Findings (${input.result.findings.length})`,
    '',
  ];

  if (input.result.findings.length === 0) {
    mdLines.push('_No advisory findings emitted for the configured checks._', '');
  } else {
    for (const f of input.result.findings) {
      const spanDesc = [
        f.sourceSpan ? `src [${f.sourceSpan.start}, ${f.sourceSpan.end})` : null,
        f.targetSpan ? `tgt [${f.targetSpan.start}, ${f.targetSpan.end})` : null,
      ]
        .filter(Boolean)
        .join(' / ');
      mdLines.push(
        `- **[${f.severity.toUpperCase()}] \`${f.kind}\`** (${f.category}${f.segmentId ? ` · ${f.segmentId}` : ''}${spanDesc ? ` · ${spanDesc}` : ''})${f.protectedOverlap ? ' · **PROTECTED**' : ''}`,
      );
      mdLines.push(`  - Surface: \`${f.observedSurface.replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ')}\``);
      mdLines.push(
        `  - Advisory Suggestion: ${f.suggestedForm ? `\`${f.suggestedForm.replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ')}\`` : '_None (disallowed or unavailable)_'}`,
      );
      mdLines.push(`  - Rationale: ${f.rationale.replace(/[\r\n]+/g, ' ')}`);
      if (input.includeExcerpts) {
        const ex = resolveFindingExcerpts(f, input.singleText, segmentMap);
        if (ex.sourceExcerpt) mdLines.push(`  - Source Excerpt: "${ex.sourceExcerpt}"`);
        if (ex.targetExcerpt) mdLines.push(`  - Target Excerpt: "${ex.targetExcerpt}"`);
      }
    }
    mdLines.push('');
  }

  mdLines.push('## Limitations & Disclosures', '');
  for (const lim of input.result.limitations) {
    mdLines.push(`- ${lim}`);
  }
  mdLines.push('');

  const content = mdLines.join('\n');
  return {
    format: 'markdown',
    mimeType: 'text/markdown;charset=utf-8',
    filename: `termforge-writing-qa-report-${stamp}.md`,
    content,
    byteLength: new TextEncoder().encode(content).byteLength,
  };
}
