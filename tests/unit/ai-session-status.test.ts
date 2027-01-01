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

  it('clears readiness and stale success when the selected account model disappears', () => {
    const next = applyLocalChatgptStatusSnapshot(createInitialAiSessionState(), {
      authenticated: true, planUsageEnabled: true, selectedModelId: 'removed',
      models: [{ id: 'other', displayName: 'Other' }],
      lastSuccessfulRequestIso: '2026-12-07T12:30:00.000Z',
    });
    expect(next.localChatgptPlanReady).toBe(false);
    expect(next.localChatgptSelectedModelId).toBeNull();
    expect(next.localChatgptLastSuccessAt).toBeNull();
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
      callerAccessToken: 'synthetic-caller',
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

describe('provider access mode prerequisites', () => {
  const meta = {
    providerId: 'chatgpt-siwc', displayName: 'ChatGPT', configured: true,
    callerAuthOpen: true, hasServerCredential: true, authorizedEndpointEnabled: true,
    reachabilityStatus: 'unverified', lastSuccessfulRequestIso: null,
    authMechanism: 'server-env', defaultModelId: 'synthetic', allowedModels: ['synthetic'],
    setupRequirementNote: '', fallbackModeLabel: '', costOrBillingDisclosure: '',
  } as const;
  const session = { callerAccessToken: 'synthetic-caller', localChatgptPlanReady: true };

  it('never counts a local plan as an API key, or an API key as a local plan', () => {
    const planOnly = { ...meta, configured: false, hasServerCredential: false, authorizedEndpointEnabled: false };
    expect(describeProviderConnectionBadge({ ...session, meta: planOnly }).readyForDirectInvocation).toBe(false);
    expect(describeProviderConnectionBadge({ ...session, meta: planOnly, chatgptPlanMode: true }).readyForDirectInvocation).toBe(true);
    expect(describeProviderConnectionBadge({
      ...session, meta, chatgptPlanMode: true, localChatgptPlanReady: false,
    }).readyForDirectInvocation).toBe(false);
  });

  it('requires a session caller token even for an independently connected plan', () => {
    expect(describeProviderConnectionBadge({
      meta: undefined, callerAccessToken: '', localChatgptPlanReady: true, chatgptPlanMode: true,
    }).readyForDirectInvocation).toBe(false);
  });

  it('requires an open caller gate for both modes and an enabled API endpoint for API keys', () => {
    for (const chatgptPlanMode of [false, true]) {
      expect(describeProviderConnectionBadge({
        ...session, meta: { ...meta, callerAuthOpen: false }, chatgptPlanMode,
      }).readyForDirectInvocation).toBe(false);
    }
    expect(describeProviderConnectionBadge({
      ...session, meta: { ...meta, authorizedEndpointEnabled: false },
    }).readyForDirectInvocation).toBe(false);
  });

  it('attributes a successful request only to its own ChatGPT access mode', () => {
    const successAt = '2026-12-08T12:00:00.000Z';
    const api = { ...meta, reachabilityStatus: 'reachable', lastSuccessfulRequestIso: successAt } as const;
    const plan = { ...session, chatgptPlanMode: true };
    expect(describeProviderConnectionBadge({ ...plan, meta: api }).reachability).toBe('unverified');
    const planSuccess = { ...plan, localChatgptLastSuccessAt: successAt };
    expect(describeProviderConnectionBadge({ ...planSuccess, meta: undefined }).reachability).toBe('reachable');
    expect(describeProviderConnectionBadge({
      ...planSuccess, chatgptPlanMode: false, meta: { ...api, lastSuccessfulRequestIso: null, reachabilityStatus: 'unverified' },
    }).reachability).toBe('unverified');
  });
});
