import { describe, expect, it } from 'vitest';
import {
  APPROVED_SYNTHETIC_IMPORT_FIXTURES,
  DELIMITED_INTAKE_LIMITS,
  DelimitedParseError,
  SyntheticImportPolicyError,
} from '@/domain/delimited-intake';
import {
  GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED,
  neutralizeCsvFormulaCell,
  planBoundedDelimitedImportChunks,
  stageBoundedGeneralSyntheticDelimitedInput,
} from '@/domain/general-delimited-intake';
import { createEmptySnapshot } from '@/domain/schema';
import { applyStagingMapping, STAGING_MAPPING_SCHEMA_VERSION } from '@/domain/staging-mapping';
import {
  buildSuggestedInitialDecisions,
  evaluateStagingReview,
} from '@/domain/staging-review';

describe('R6: Bounded General Delimited CSV/TSV Intake & Multi-Batch Chunking (H12 / F09)', () => {
  it('keeps default untrusted CSV intake fail-closed behind the SHA-256 synthetic allowlist', async () => {
    expect(GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED).toBe(false);

    const unallowlistedCsv = 'term,lang,role\nsynthetic enzyme,en,preferred\n';
    await expect(
      stageBoundedGeneralSyntheticDelimitedInput(unallowlistedCsv, {
        delimiter: ',',
      }),
    ).rejects.toThrow(SyntheticImportPolicyError);

    const approvedFixture = APPROVED_SYNTHETIC_IMPORT_FIXTURES[0]!;
    const approvedReport = await stageBoundedGeneralSyntheticDelimitedInput(
      approvedFixture.rawText,
      {
        delimiter: approvedFixture.delimiter,
      },
    );
    expect(approvedReport.mode).toBe('sha256-allowlisted-fixture');
    expect(approvedReport.stage.approvedFixtureId).toBe(approvedFixture.id);
    expect(approvedReport.formulaFindings.length).toBeGreaterThanOrEqual(1);
  });

  it('stages bounded general synthetic CSV/TSV when explicit qualification flag is enabled and rejects malformed or oversized inputs', async () => {
    const validSyntheticCsv = [
      'group_key,term_text,lang_tag,role_tag',
      'GRP-1,mitochondrial oxidative phosphorylation,en,preferred',
      'GRP-1,mitokondriyal oksidatif fosforilasyon,tr,preferred',
      'GRP-2,=SUM(A1:B2)+ATP,en,alternative',
    ].join('\n');

    const report = await stageBoundedGeneralSyntheticDelimitedInput(validSyntheticCsv, {
      delimiter: ',',
      allowGeneralSyntheticQualification: true,
    });

    expect(report.mode).toBe('bounded-general-synthetic-qualification');
    expect(report.stage.rows.length).toBe(3);
    expect(report.formulaFindings.length).toBe(1);
    expect(report.formulaFindings[0]?.leadingChar).toBe('=');
    expect(neutralizeCsvFormulaCell('=SUM(A1:B2)')).toBe("'=SUM(A1:B2)");
    expect(neutralizeCsvFormulaCell('normal term')).toBe('normal term');

    // Reject disallowed C0 control character (0x07 BEL)
    await expect(
      stageBoundedGeneralSyntheticDelimitedInput('term,lang\nbad\u0007cell,en\n', {
        delimiter: ',',
        allowGeneralSyntheticQualification: true,
      }),
    ).rejects.toThrow(DelimitedParseError);

    // Reject ragged column counts fail-closed
    await expect(
      stageBoundedGeneralSyntheticDelimitedInput('term,lang,role\nonly_two,en\n', {
        delimiter: ',',
        allowGeneralSyntheticQualification: true,
      }),
    ).rejects.toThrow(DelimitedParseError);
  });

  it('partitions large reviewed tables (>250 operations) into ordered <=250-op atomic chunks without splitting concept groups', async () => {
    const lines = ['group_key,term_text,lang_tag,role_tag'];
    for (let i = 1; i <= 160; i += 1) {
      lines.push(`G-${i},synthetic concept term ${i} EN,en,preferred`);
      lines.push(`G-${i},sentetik kavram terimi ${i} TR,tr,preferred`);
    }
    const report = await stageBoundedGeneralSyntheticDelimitedInput(lines.join('\n'), {
      delimiter: ',',
      allowGeneralSyntheticQualification: true,
    });

    const snapshot = createEmptySnapshot();
    const mapped = applyStagingMapping(
      report.stage,
      {
        mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
        termColumnIndex: 1,
        languageSource: { kind: 'column', columnIndex: 2, missingPolicy: 'error' },
        roleSource: { kind: 'column', columnIndex: 3, missingPolicy: 'unspecified' },
        groupKeyColumnIndex: 0,
        textTransform: 'trim-collapse-spaces',
      },
      snapshot.libraryRevision,
    );
    const decisions = buildSuggestedInitialDecisions(mapped, snapshot);
    const review = evaluateStagingReview(mapped, snapshot, decisions);

    expect(review.canBuildProposal).toBe(true);
    // 160 groups * (2 ops for first row + 1 op for second row) = 480 operations > 250 limit
    const chunks = planBoundedDelimitedImportChunks(review);
    expect(chunks.length).toBe(2);
    for (const chunk of chunks) {
      expect(chunk.estimatedOperationCount).toBeLessThanOrEqual(
        DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations,
      );
      // Every group consists of 2 rows, so rowIds length must be even
      expect(chunk.rowIds.length % 2).toBe(0);
    }
    expect(chunks[0]!.rowIds.length + chunks[1]!.rowIds.length).toBe(320);
  });
});
