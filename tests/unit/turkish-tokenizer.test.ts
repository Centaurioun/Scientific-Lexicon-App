import { describe, expect, it } from 'vitest';
import {
  parseTurkishDocument,
  tokenizeTurkishDocument,
  turkishSurfaceLowercase,
} from '@/application/turkish-tokenizer';

describe('WP07 U2: Turkish/mixed Unicode tokenization, symbol preservation, and Markdown exclusions', () => {
  it('preserves exact UTF-16 slices across Turkish I/İ/ı/i, combining marks, emoji, and scientific symbols', () => {
    const markdown = [
      '# Başlık: p53 ve CD4+ Analizi',
      '',
      "İstanbul'da `p53'ün` ve [HLA-B27](https://example.org/HLA-B27) dışında p53'ün, CD4++, HLA-B, TNF-α, 0.05 (p < 0,05) ile 🧬 kök hücresi değerlendirildi. Dr. Kaya a\u0302l\u0131nt\u0131s\u0131n\u0131 sundu.",
      '',
      '```ts',
      'const ignored = "periodontal bağın";',
      '```',
    ].join('\n');

    const parsed = parseTurkishDocument(markdown, 'markdown');
    const result = tokenizeTurkishDocument(parsed);

    expect(result.incomplete).toBe(false);
    expect(result.tokens.length).toBeGreaterThan(0);

    // Every token must match exact UTF-16 slice and avoid split surrogates
    for (const tok of result.tokens) {
      expect(markdown.slice(tok.start, tok.end)).toBe(tok.surface);
      expect(tok.surface.length).toBe(tok.end - tok.start);
    }

    // Inline code (`p53'ün`), link destination (`https://example.org/HLA-B27`), and code fence excluded
    expect(result.tokens.some((t) => t.surface.includes('example.org'))).toBe(false);
    expect(result.tokens.some((t) => t.surface === 'ignored')).toBe(false);
    expect(result.tokens.some((t) => t.surface === 'bağın')).toBe(false);

    // Link label HLA-B27 IS eligible text
    const hlaB27 = result.tokens.find((t) => t.surface === 'HLA-B27');
    expect(hlaB27).toBeDefined();
    expect(hlaB27?.tokenClass).toBe('symbol-code');

    // Exact scientific tokens preserved atomically
    expect(result.tokens.find((t) => t.surface === 'p53')?.tokenClass).toBe('symbol-code');
    expect(result.tokens.find((t) => t.surface === 'CD4+')?.tokenClass).toBe('symbol-code');
    expect(result.tokens.find((t) => t.surface === 'CD4++')?.tokenClass).toBe('symbol-code');
    expect(result.tokens.find((t) => t.surface === 'HLA-B')?.tokenClass).toBe('symbol-code');
    expect(result.tokens.find((t) => t.surface === 'TNF-α')?.tokenClass).toBe('symbol-code');

    // Symbol + apostrophe preserved as symbol-apostrophe (never mistaken for pure lexical Turkish stem)
    const p53Apos = result.tokens.find((t) => t.surface === "p53'ün");
    expect(p53Apos).toBeDefined();
    expect(p53Apos?.tokenClass).toBe('symbol-apostrophe');

    // Turkish apostrophe proper noun preserved with exact UTF-16 slice & Turkish lowercasing
    const istanbul = result.tokens.find((t) => t.surface === "İstanbul'da");
    expect(istanbul).toBeDefined();
    expect(istanbul?.tokenClass).toBe('lexical-apostrophe');
    expect(istanbul?.apostropheStem).toBe('İstanbul');
    expect(istanbul?.apostropheSuffix).toBe('da');
    expect(turkishSurfaceLowercase('I İ ı i')).toBe('ı i ı i');

    // Emoji preserved whole as 2 UTF-16 code units, never split
    const dnaEmoji = result.tokens.find((t) => t.surface === '🧬');
    expect(dnaEmoji).toBeDefined();
    expect(dnaEmoji!.end - dnaEmoji!.start).toBe(2);
    expect(dnaEmoji?.tokenClass).toBe('emoji-or-symbol');

    // Combining mark kept intact inside token surface
    const combiningTok = result.tokens.find((t) => t.surface.includes('a\u0302'));
    expect(combiningTok).toBeDefined();
    expect(markdown.slice(combiningTok!.start, combiningTok!.end)).toBe(combiningTok!.surface);

    // Decimals 0.05 and 0,05 must NOT split sentences; Dr. abbreviation must NOT split sentence
    const drTok = result.tokens.find((t) => t.surface === 'Dr.');
    const kayaTok = result.tokens.find((t) => t.surface === 'Kaya');
    expect(drTok).toBeDefined();
    expect(kayaTok).toBeDefined();
    expect(drTok?.sentenceId).toBe(kayaTok?.sentenceId);

    const dec1 = result.tokens.find((t) => t.surface === '0.05');
    const dec2 = result.tokens.find((t) => t.surface === '0,05');
    expect(dec1?.tokenClass).toBe('numeric');
    expect(dec2?.tokenClass).toBe('numeric');
    expect(dec1?.sentenceId).toBe(dec2?.sentenceId);
  });

  it('respects bounded token scan limit without silent truncation', () => {
    const largeText = Array.from({ length: 120 }, (_, i) => `kelime${i}`).join(' ');
    const parsed = parseTurkishDocument(largeText, 'txt');
    const bounded = tokenizeTurkishDocument(parsed, { maxTokens: 50 });

    expect(bounded.incomplete).toBe(true);
    expect(bounded.incompleteReason).toMatch(/50/);
    expect(bounded.tokens.length).toBeLessThanOrEqual(50);
  });
});
