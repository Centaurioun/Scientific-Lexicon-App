import { describe, expect, it } from 'vitest';
import {
  executeGlobalSearch,
  validateNavigationIntentTarget,
} from '@/features/global-search/global-search-engine';
import type {
  GlobalNavigationIntent,
  GlobalSearchInventorySources,
} from '@/features/global-search/global-search-types';

const unavailableSources: GlobalSearchInventorySources = {
  librarySnapshot: null,
  libraryError: 'Synthetic unavailable store',
  phrasebankRecord: null,
  phrasebankError: 'Synthetic unavailable store',
  activeRun: null,
  discoverGroups: [],
  discoverEpoch: 0,
  sharedSource: null,
  sharedTarget: null,
};

describe('UXP-00 direct Settings navigation contract', () => {
  it('keeps direct workspace routes available even if both stores are unavailable, without returning them in terminology search', () => {
    for (const route of ['/', '/extraction', '/library', '/enrichment','/phrasebank','/writing-qa','/turkish','/exchange','/settings'] as const) {
      expect(validateNavigationIntentTarget({kind:'workspace-route',route,label:route},unavailableSources).valid).toBe(true);
    }
    expect(executeGlobalSearch({query:'Settings',sources:unavailableSources}).items).toEqual([]);
  });

  it('validates all seven internal Settings intents without exposing search results', () => {
    for(const panel of ['advanced-diagnostics','ai-connection-settings','general','local-model-settings','privacy-storage','search-preferences','semantic-index'] as const) {
      expect(validateNavigationIntentTarget({kind:'settings-panel',route:'/settings',panel,label:panel},unavailableSources).valid).toBe(true);
    }
    expect(executeGlobalSearch({query:'',sources:unavailableSources}).items).toEqual([]);
  });

  it('rejects a Settings intent addressed to a different workspace', () => {
    const intent = {
      kind: 'settings-panel', route: '/library',
      panel: 'local-model-settings', label: 'Settings',
    } as unknown as GlobalNavigationIntent;
    expect(validateNavigationIntentTarget(intent, unavailableSources).valid).toBe(false);
  });

  it('rejects a forged Settings panel key even on an allowlisted route', () => {
    const intent = {
      kind: 'settings-panel', route: '/settings',
      panel: 'unrecognized-panel', label: 'Settings',
    } as unknown as GlobalNavigationIntent;
    expect(validateNavigationIntentTarget(intent, unavailableSources).valid).toBe(false);
  });
});
