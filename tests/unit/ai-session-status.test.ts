import { describe, expect, it } from 'vitest';
import type { AiProvidersStatusResponse } from '@/application/ai-providers';
import {
  applyAiProviderStatusSnapshot,
  applyLocalChatgptStatusSnapshot,
  createInitialAiSessionState,
  describeProviderConnectionBadge,
  type LocalChatgptStatusSnapshot,
} from '@/features/ai-session/ai-session-store';

describe('AI session provider status snapshots', () => {
  it('keeps local ChatGPT plan status when the separate API status request fails', () => {
    const current = {
      ...createInitialAiSessionState(),
      localChatgptPlanReady: true,
      localChatgptSelectedModelId: 'model-a',
      localChatgptAccountRef: 'account-a',
      localChatgptCredentialEpoch: 4,
      localChatgptLastSuccessAt: '2026-12-07T12:00:00.000Z',
      localChatgptModels: [{ id: 'model-a', displayName: 'Model A' }],
    };

    const next = applyAiProviderStatusSnapshot(current, null);

    expect(next.providerStatus).toBeNull();
    expect(next.localChatgptPlanReady).toBe(true);
    expect(next.localChatgptAccountRef).toBe('account-a');
    expect(next.localChatgptCredentialEpoch).toBe(4);
  });

  it('keeps API provider status when the local ChatGPT plan status request fails', () => {
    const providerStatus = { providers: {} } as AiProvidersStatusResponse;
    const current = {
      ...createInitialAiSessionState(),
      providerStatus,
      localChatgptPlanReady: true,
      localChatgptSelectedModelId: 'model-a',
      localChatgptAccountRef: 'account-a',
      localChatgptCredentialEpoch: 4,
      localChatgptLastSuccessAt: '2026-12-07T12:00:00.000Z',
      localChatgptModels: [{ id: 'model-a', displayName: 'Model A' }],
    };

    const next = applyLocalChatgptStatusSnapshot(current, null);

    expect(next.providerStatus).toBe(providerStatus);
    expect(next.localChatgptPlanReady).toBe(false);
    expect(next.localChatgptSelectedModelId).toBeNull();
    expect(next.localChatgptAccountRef).toBeNull();
    expect(next.localChatgptCredentialEpoch).toBe(0);
    expect(next.localChatgptLastSuccessAt).toBeNull();
    expect(next.localChatgptModels).toEqual([]);
  });

  it('applies only the current local plan snapshot fields', () => {
    const snapshot: LocalChatgptStatusSnapshot = {
      authenticated: true,
      planUsageEnabled: true,
      selectedModelId: 'model-b',
      accountRef: 'account-b',
      credentialEpoch: 9,
      lastSuccessfulRequestIso: '2026-12-07T12:30:00.000Z',
      models: [{ id: 'model-b', displayName: 'Model B' }],
    };

    const next = applyLocalChatgptStatusSnapshot(createInitialAiSessionState(), snapshot);

    expect(next.localChatgptPlanReady).toBe(true);
    expect(next.localChatgptSelectedModelId).toBe('model-b');
    expect(next.localChatgptAccountRef).toBe('account-b');
    expect(next.localChatgptCredentialEpoch).toBe(9);
    expect(next.localChatgptLastSuccessAt).toBe('2026-12-07T12:30:00.000Z');
    expect(next.localChatgptModels).toEqual(snapshot.models);
    expect(next.providerStatus).toBeNull();
  });

  it('keeps local plan invocation available when API provider status is unavailable', () => {
    const badge = describeProviderConnectionBadge({
      meta: undefined,
      callerAccessToken: '',
      localChatgptPlanReady: true,
      chatgptPlanMode: true,
    });

    expect(badge.reachability).toBe('unverified');
    expect(badge.readyForDirectInvocation).toBe(true);
  });
});

it('rejects incomplete capability maps and string booleans instead of reporting readiness', () => {
  const initial = createInitialAiSessionState();
  expect(applyAiProviderStatusSnapshot(initial, { providers: {} } as AiProvidersStatusResponse)
    .providerStatus).toBeNull();
  const malformed = JSON.parse('{"authenticated":"false","planUsageEnabled":true}');
  expect(applyLocalChatgptStatusSnapshot(initial, malformed).localChatgptPlanReady).toBe(false);
});

it('clears unusable local model catalogs before Writing QA can consume them', () => {
  const malformed = JSON.parse('{"authenticated":true,"planUsageEnabled":true,"models":[null]}');
  const next = applyLocalChatgptStatusSnapshot(createInitialAiSessionState(), malformed);
  expect(next.localChatgptModels).toEqual([]);
  expect(next.localChatgptPlanReady).toBe(false);
});
