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
  it('offers Settings as an independent workspace even if both stores are unavailable', () => {
    const result = executeGlobalSearch({ query: '', sources: unavailableSources });
    const routes = result.items
      .map(item => item.intent)
      .filter(intent => intent.kind === 'workspace-route')
      .map(intent => intent.route);
    expect(routes).toContain('/settings');
    for (const previous of ['/', '/extraction', '/library', '/enrichment',
      '/phrasebank', '/writing-qa', '/turkish', '/exchange']) {
      expect(routes).toContain(previous);
    }
  });

  it('routes all seven Settings search actions to their dedicated sections', () => {
    const result = executeGlobalSearch({ query: '', sources: unavailableSources });
    const settings = result.items.map(item => item.intent)
      .filter(intent => intent.kind === 'settings-panel');
    expect(settings).toHaveLength(7);
    expect(settings.map(intent => [intent.panel, intent.route]).sort()).toEqual([
      ['advanced-diagnostics', '/settings'],
      ['ai-connection-settings', '/settings'],
      ['general', '/settings'],
      ['local-model-settings', '/settings'],
      ['privacy-storage', '/settings'],
      ['search-preferences', '/settings'],
      ['semantic-index', '/settings'],
    ]);
    for (const intent of settings) {
      expect(validateNavigationIntentTarget(intent, unavailableSources).valid).toBe(true);
    }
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
