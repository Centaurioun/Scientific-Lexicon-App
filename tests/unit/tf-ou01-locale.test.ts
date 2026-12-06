import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UI_LOCALE, UI_LOCALE_STORAGE_KEY, normalizeUiLocale,
  translate, UI_MESSAGES, WORKSPACE_DESTINATIONS,
} from '@/features/ui-locale/locale-catalog';
import { ALLOWED_WORKSPACE_ROUTES, type GlobalSearchInventorySources, type GlobalNavigationIntent } from '@/features/global-search/global-search-types';
import { validateNavigationIntentTarget } from '@/features/global-search/global-search-engine';

const emptySources: GlobalSearchInventorySources = {
  librarySnapshot: null, phrasebankRecord: null, activeRun: null,
  discoverGroups: [], discoverEpoch: 0, sharedSource: null, sharedTarget: null,
};

describe('TF-OU-01-B01 shared presentation contracts', () => {
  it('defaults to English and accepts only the two UI locale values', () => {
    expect(DEFAULT_UI_LOCALE).toBe('en');
    expect(normalizeUiLocale(null)).toBe('en');
    expect(normalizeUiLocale('tr')).toBe('tr');
    expect(normalizeUiLocale('en')).toBe('en');
    for (const value of ['TR', 'fr', '', '{"locale":"tr"}', 'synthetic manuscript']) {
      expect(normalizeUiLocale(value)).toBe('en');
    }
    expect(UI_LOCALE_STORAGE_KEY).toBe('termforge.ui-locale.v1');
  });

  it('keeps both catalogs complete and each allowed destination uniquely named', () => {
    expect(Object.keys(UI_MESSAGES.tr).sort()).toEqual(Object.keys(UI_MESSAGES.en).sort());
    expect(WORKSPACE_DESTINATIONS.map(x => x.href).sort()).toEqual([...ALLOWED_WORKSPACE_ROUTES].sort());
    for (const locale of ['en', 'tr'] as const) {
      const labels = WORKSPACE_DESTINATIONS.map(x => translate(locale, x.labelKey));
      expect(new Set(labels).size).toBe(9);
      for (const key of Object.keys(UI_MESSAGES.en) as (keyof typeof UI_MESSAGES.en)[]) {
        expect(translate(locale, key).trim().length, key).toBeGreaterThan(0);
      }
    }
    expect(translate('en', 'nav.lexicon')).toBe('Lexicon');
    expect(translate('tr', 'nav.lexicon')).toBe('Terim Sözlüğü');
    expect(translate('en', 'nav.writing')).toBe('Manuscript & Translation Review');
  });

  it('accepts only supported typed manuscript modes on the writing route', () => {
    for (const writingMode of ['single-document', 'bilingual-pair'] as const) {
      expect(validateNavigationIntentTarget({
        kind: 'workspace-route', route: '/writing-qa', label: 'Review', writingMode,
      }, emptySources).valid).toBe(true);
      expect(validateNavigationIntentTarget({
        kind: 'workspace-route', route: '/library', label: 'Review', writingMode,
      }, emptySources).valid).toBe(false);
    }
    const invalid = {
      kind: 'workspace-route', route: '/writing-qa', label: 'Review', writingMode: 'arbitrary',
    } as unknown as GlobalNavigationIntent;
    expect(validateNavigationIntentTarget(invalid, emptySources).valid).toBe(false);
    expect(validateNavigationIntentTarget({kind: 'workspace-route', route: '/settings', label: 'Settings'}, emptySources).valid).toBe(true);
  });
});
