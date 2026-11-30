import { describe, expect, it } from 'vitest';
import { createBackup, serializeBackupFile } from '@/domain/backup';
import { createEmptySnapshot } from '@/domain/schema';
import {
  createEmptyPhraseEditorialWorkspace,
  PHRASEBANK_LIMITS,
} from '@/domain/phrasebank';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';
import {
  parseAndVerifyPhraseEditorialPortableBytes,
  PHRASE_EDITORIAL_PORTABLE_FORMAT,
  planPortableWorkspaceReopen,
  serializePhraseEditorialPortableWorkspace,
} from '@/domain/phrasebank-portable';
import { exportPhrasebankPresentation } from '@/application/phrasebank-export';

describe('WP05 P6: Separate portable workspace envelope & CSV/MD/TXT presentation exports', () => {
  it('roundtrips termforge-phrase-editorial-workspace v1 with SHA-256 verification and enforces empty-context or explicit discard + consent reopen policy', async () => {
    const sample = buildSyntheticPhraseEditorialSample();
    const { envelope, jsonText, byteLength } =
      await serializePhraseEditorialPortableWorkspace(sample);

    expect(envelope.format).toBe(PHRASE_EDITORIAL_PORTABLE_FORMAT);
    expect(envelope.version).toBe(1);
    expect(envelope.syntheticOnly).toBe(true);
    expect(envelope.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(byteLength).toBeLessThanOrEqual(PHRASEBANK_LIMITS.maxPortableBytes);

    const verified = await parseAndVerifyPhraseEditorialPortableBytes(
      new TextEncoder().encode(jsonText),
    );
    expect(verified.snapshot).toEqual(sample);

    // Reopen into empty workspace requires explicit synthetic consent
    const noConsent = planPortableWorkspaceReopen(
      createEmptyPhraseEditorialWorkspace(),
      verified,
      { syntheticConsentChecked: false, confirmDiscardNonEmpty: false },
    );
    expect(noConsent.ok).toBe(false);

    const emptyOk = planPortableWorkspaceReopen(
      createEmptyPhraseEditorialWorkspace(),
      verified,
      { syntheticConsentChecked: true, confirmDiscardNonEmpty: false },
    );
    expect(emptyOk.ok).toBe(true);

    // Reopen into non-empty workspace blocked unless explicit discard is confirmed
    const nonEmptyBlocked = planPortableWorkspaceReopen(sample, verified, {
      syntheticConsentChecked: true,
      confirmDiscardNonEmpty: false,
    });
    expect(nonEmptyBlocked.ok).toBe(false);

    const nonEmptyConfirmed = planPortableWorkspaceReopen(sample, verified, {
      syntheticConsentChecked: true,
      confirmDiscardNonEmpty: true,
    });
    expect(nonEmptyConfirmed.ok).toBe(true);
  });

  it('rejects tampered digest, canonical termforge-backup files, prototype keys, invalid UTF-8, deep JSON (>16), and >2 MiB payloads fail-closed', async () => {
    const sample = buildSyntheticPhraseEditorialSample();
    const { jsonText } = await serializePhraseEditorialPortableWorkspace(sample);

    // 1. Tampered digest
    const tampered = jsonText.replace('formal-academic', 'clinical-scientific');
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(tampered)),
    ).rejects.toThrow(/digest|tampered/i);

    // 2. Canonical LibrarySnapshot backup file rejected explicitly
    const canonicalBackup = await createBackup(createEmptySnapshot());
    const canonicalText = serializeBackupFile(canonicalBackup);
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(canonicalText)),
    ).rejects.toThrow(/canonical|format/i);

    // 3. Prototype pollution key rejected
    const protoPayload = '{"format":"termforge-phrase-editorial-workspace","version":1,"__proto__":{"polluted":true}}';
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(protoPayload)),
    ).rejects.toThrow(/prototype|forbidden/i);

    // 4. Malformed UTF-8 bytes rejected
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new Uint8Array([0xff, 0xfe, 0x00, 0x80])),
    ).rejects.toThrow(/UTF-8/i);

    // 5. Over-size > 2 MiB rejected before JSON parse
    const huge = new Uint8Array(PHRASEBANK_LIMITS.maxPortableBytes + 16);
    await expect(parseAndVerifyPhraseEditorialPortableBytes(huge)).rejects.toThrow(/2 MiB/i);

    // 6. Nesting depth > 16 rejected
    const deepJson = '{"a":'.repeat(20) + '1' + '}'.repeat(20);
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(deepJson)),
    ).rejects.toThrow(/depth/i);
  });

  it('produces deterministic CSV (with formula-injection escaping), Markdown, and TXT presentation exports with explicit loss reports', () => {
    const sample = buildSyntheticPhraseEditorialSample();
    const withFormula = {
      ...sample,
      variants: [
        ...sample.variants.slice(0, -1),
        {
          ...sample.variants[sample.variants.length - 1],
          text: '=CMD|calc!A0 formula probe',
        },
      ],
    };

    const csvOut = exportPhrasebankPresentation(withFormula, 'csv');
    expect(csvOut.content).toContain("\"'=CMD|calc!A0 formula probe\"");
    expect(csvOut.lossReport.notRecoverableBackup).toBe(true);
    expect(csvOut.lossReport.notTbxOrTmx).toBe(true);
    expect(csvOut.lossReport.omittedRuleCount).toBe(sample.rules.length);
    expect(csvOut.lossReport.omittedProfileCount).toBe(sample.profiles.length);

    const mdOut = exportPhrasebankPresentation(sample, 'md');
    expect(mdOut.content).toContain('| Phrase ID |');
    expect(mdOut.lossReport.notRecoverableBackup).toBe(true);

    const txtOut = exportPhrasebankPresentation(sample, 'txt');
    expect(txtOut.rowCount).toBe(sample.variants.length);
    expect(txtOut.lossReport.notRecoverableBackup).toBe(true);
  });
});
