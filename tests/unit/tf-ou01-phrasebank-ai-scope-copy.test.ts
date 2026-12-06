import { describe, expect, it } from 'vitest';
import { presentPhrasebankNotice, presentPhrasebankError, presentPhrasebankContext, presentPhrasebankDenseBlock } from '@/features/phrasebank/phrasebank-copy';
import { presentAiScopePreview } from '@/features/extraction/ai-scope-copy';

describe('Phrasebank presentation', () => {
  it('distinguishes session-only sample from canonical storage and keeps counts', () => {
    const text = 'Loaded project-authored synthetic EN/TR IMRaD sample (Rev 1, 12 phrases, 4 literal advisory rules). Session-only — unsaved edits are lost on reload.';
    expect(presentPhrasebankNotice('en', text)).toBe(text);
    const tr = presentPhrasebankNotice('tr', text);
    for (const literal of ['Rev 1', '12', '4', 'sentetik', 'yalnızca oturum']) expect(tr.toLowerCase()).toContain(literal.toLowerCase());
  });
  it('keeps verified portable filename and revision literal without equating it to a canonical backup', () => {
    const filename = 'sample-{revision}-$&.json';
    const text = 'Verified portable file "' + filename + '" (Rev 4, 12 phrases, 3 rules, SHA-256 valid). Confirm consent to open.';
    const tr = presentPhrasebankNotice('tr', text);
    expect(tr).toContain(filename);
    expect(tr).toContain('Rev 4');
    expect(tr).toContain('SHA-256');
    expect(tr).toContain('onay');
  });
  it('distinguishes portable digest failure and explicit synthetic-only consent', () => {
    const digest = 'a'.repeat(64);
    expect(presentPhrasebankError('tr', 'Portable phrase/editorial SHA-256 digest mismatch (expected ' + digest + ', received ' + 'b'.repeat(64) + '). File appears corrupted or tampered.')).toContain('SHA-256');
    expect(presentPhrasebankError('tr', 'Confirm synthetic-only workspace consent (G4 NOT READY) before opening a portable phrase/editorial workspace file.')).toContain('G4');
  });
  it('keeps separate rule scope and phrase-only facets explicit', () => {
    const text = 'Declarative editorial rules are scoped by language (en) and section (methods); phrase-only facets (register=formal) apply only to Phrases & Collocations.';
    const tr = presentPhrasebankContext('tr', text);
    expect(tr).toContain('en');
    expect(tr).toContain('methods');
    expect(tr).toContain('register=formal');
    expect(tr).toContain('yalnızca');
  });
  it('preserves unknown scientific evidence rather than translating it', () => {
    const text = 'p53 P53 β-catenin';
    expect(presentPhrasebankNotice('tr', text)).toBe(text);
    expect(presentPhrasebankError('tr', text)).toBe(text);
  });
  it('distinguishes session-only semantic eligibility from stale durable revision', () => {
    const session = 'Current Phrasebank workspace is session-only (not backed by a verified saved local workspace). Local semantic RRF uses only verified durable workspace embeddings; exact and lexical search remain active over all live session entries.';
    const stale = 'Session revision (Rev 7) differs from verified durable workspace revision (Rev 4). Using exact and lexical search over live session state.';
    expect(presentPhrasebankDenseBlock('tr', session)).toContain('yalnızca oturumda');
    expect(presentPhrasebankDenseBlock('tr', stale)).toContain('Rev 7');
    expect(presentPhrasebankDenseBlock('tr', stale)).toContain('Rev 4');
  });
  it('does not misrepresent a reviewed edit as session-only when local saving may be active', () => {
    const text = 'Applied reviewed session change -> Workspace Rev 9. Remember: session-only until saved via Portable Workspace JSON.';
    expect(presentPhrasebankNotice('en', text)).toContain('Check local saving status');
    expect(presentPhrasebankNotice('en', text)).not.toContain('session-only');
    expect(presentPhrasebankNotice('tr', text)).toContain('Rev 9');
  });
});

describe('AI scope preview', () => {
  it('does not invent counts or consent text before a plan is available', () => {
    const preview = presentAiScopePreview('tr', null, null, 'Provider A');
    expect(preview.groups).toContain('hesaplanmadı');
    expect(preview.lexicon).toContain('hesaplanmadı');
    expect(preview.consent).toContain('hazırlan');
    expect(preview.send).not.toMatch(/\d/);
    expect(preview.planKnown).toBe(false);
    expect(preview.contextKnown).toBe(false);
  });
  it('distinguishes a computed zero from missing context', () => {
    const plan = { totalEligibleGroups: 5, packets: [{}, {}], totalByteLength: 2048 };
    const known = presentAiScopePreview('en', plan, 0, 'Provider A');
    const missing = presentAiScopePreview('en', plan, null, 'Provider A');
    expect(known.lexicon).toContain('0');
    expect(known.contextKnown).toBe(true);
    expect(missing.contextKnown).toBe(false);
    expect(missing.lexicon).not.toBe(known.lexicon);
    expect(known.consent).toContain('5 candidate groups in 2 bounded packet(s)');
    expect(known.consent).toContain('2.0 KiB');
    expect(known.consent).toContain('Provider A');
  });
});
