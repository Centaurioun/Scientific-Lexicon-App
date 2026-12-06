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
    expect(preview.consent).toContain('Onay vermeden önce paket planını hazırlayın');
    expect(preview.consent).toContain('Kesin kapsam, içerik ve boyut henüz kullanılamıyor');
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

describe('Closure: Phrasebank approval and portable integrity', () => {
  const cases = [
  [
    "Saved Phrasebank workspace digest mismatch.",
    "Saved Phrasebank workspace digest mismatch.",
    "Kayıtlı Akademik İfadeler çalışma alanının bütünlük özeti eşleşmiyor. Doğrulanmamış kaydı açmayın; doğrulanmış taşınabilir kopyayı kontrol edin."
  ],
  [
    "Proposal payload digest mismatch (proposal appears tampered).",
    "Proposal payload digest mismatch (proposal appears tampered).",
    "Öneri içeriğinin bütünlük özeti eşleşmiyor; öneri değiştirilmiş olabilir. Yeniden hazırlayın ve inceleyin."
  ],
  [
    "Approval does not match exact reviewed proposal digest or batchId.",
    "Approval does not match exact reviewed proposal digest or batchId.",
    "Onay, incelenen önerinin tam özetiyle veya batchId ile eşleşmiyor. Güncel öneriyi yeniden inceleyip onaylayın."
  ],
  [
    "Stale phrase/editorial workspace revision: proposal targets Rev 7, current is Rev 9.",
    "Stale phrase/editorial workspace revision: proposal targets Rev 7, current is Rev 9.",
    "Akademik İfadeler çalışma alanı güncel değil: öneri Rev 7, mevcut sürüm Rev 9. Güncel sürümle yeniden inceleyin."
  ],
  [
    "Portable phrase/editorial file JSON nesting depth exceeds maximum (64 levels).",
    "Portable phrase/editorial file JSON nesting depth exceeds maximum (64 levels).",
    "Taşınabilir akademik ifade/editoryal dosyasının JSON iç içe geçme derinliği 64 düzey sınırını aşıyor."
  ],
  [
    "Portable phrase/editorial file (2097153 bytes) exceeds 2 MiB maximum (2097152 bytes) and was rejected before parsing.",
    "Portable phrase/editorial file (2097153 bytes) exceeds 2 MiB maximum (2097152 bytes) and was rejected before parsing.",
    "Taşınabilir akademik ifade/editoryal dosyası (2097153 bayt), 2 MiB (2097152 bayt) sınırını aştığı için ayrıştırılmadan reddedildi."
  ],
  [
    "Portable phrase/editorial file (200001 UTF-16 chars) exceeds maximum 200000 characters.",
    "Portable phrase/editorial file (200001 UTF-16 chars) exceeds maximum 200000 characters.",
    "Taşınabilir akademik ifade/editoryal dosyası (200001 UTF-16 kod birimi), 200000 kod birimi sınırını aşıyor."
  ],
  [
    "Portable phrase/editorial file contains forbidden prototype property \"__proto__\".",
    "Portable phrase/editorial file contains forbidden prototype property \"__proto__\".",
    "Taşınabilir akademik ifade/editoryal dosyası yasaklı prototip alanı \"__proto__\" içeriyor."
  ],
  [
    "Portable phrase/editorial file contains non-finite number.",
    "Portable phrase/editorial file contains non-finite number.",
    "Taşınabilir akademik ifade/editoryal dosyası sonlu olmayan bir sayı içeriyor."
  ],
  [
    "Variant \"var-01\" revision drifted (expected 3, current 4).",
    "Variant \"var-01\" revision drifted (expected 3, current 4).",
    "\"var-01\" kaydı (Variant) güncel değil (beklenen sürüm 3, mevcut sürüm 4). Güncel çalışma alanını açıp yeniden inceleyin."
  ],
  [
    "Parent phrase \"phrase-01\" does not exist.",
    "Parent phrase \"phrase-01\" does not exist.",
    "\"phrase-01\" kaydı (Parent phrase) mevcut değil. Güncel çalışma alanını kontrol edip öneriyi yeniden hazırlayın."
  ],
  [
    "Rule \"rule-01\" already exists.",
    "Rule \"rule-01\" already exists.",
    "\"rule-01\" kaydı (Rule) zaten var. Mevcut kaydı inceleyip öneriyi yeniden hazırlayın."
  ],
  [
    "Editorial rule \"rule-01\" does not exist in current session.",
    "Editorial rule \"rule-01\" does not exist in current session.",
    "\"rule-01\" kaydı (Editorial rule) mevcut oturumda bulunmuyor. Güncel seçimi kontrol edin."
  ],
  [
    "Unsupported portable workspace format \"SYNTHETIC_UNKNOWN\"; expected \"termforge-phrase-editorial-workspace\" v1.",
    "Unsupported portable workspace format; expected \"termforge-phrase-editorial-workspace\" v1.",
    "Taşınabilir çalışma alanı biçimi desteklenmiyor. \"termforge-phrase-editorial-workspace\" v1 biçiminde doğrulanabilir bir dosya seçin."
  ],
  [
    "Portable phrase/editorial workspace length (200001 UTF-16 chars) exceeds maximum 200000 characters.",
    "Portable phrase/editorial workspace length (200001 UTF-16 chars) exceeds maximum 200000 characters.",
    "Taşınabilir akademik ifade/editoryal çalışma alanı (200001 UTF-16 kod birimi), 200000 kod birimi sınırını aşıyor."
  ],
  [
    "Portable phrase/editorial workspace size (2097153 bytes) exceeds 2 MiB (2097152 bytes).",
    "Portable phrase/editorial workspace size (2097153 bytes) exceeds 2 MiB (2097152 bytes).",
    "Taşınabilir akademik ifade/editoryal çalışma alanının boyutu (2097153 bayt), 2 MiB (2097152 bayt) sınırını aşıyor."
  ]
] as const;
  for (const [source, en, tr] of cases) {
    it('presents ' + source, () => {
      expect(presentPhrasebankError('en', source)).toBe(en);
      expect(presentPhrasebankError('tr', source)).toBe(tr);
    });
  }
});
