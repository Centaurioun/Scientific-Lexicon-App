import { expect, test } from '@playwright/test';

const models = {
  'manual-packet': 'local-scientific-prioritizer-v1',
  gemini: 'gemini-3.5-flash-lite',
  'chatgpt-siwc': 'gpt-6-luna',
  claude: 'claude-sonnet-4-6',
};

for (const workspace of ['Lexicon', 'Data Management']) {
  for (const withCaller of [false, true]) {
    test(`${workspace} checks the selected provider ${withCaller ? 'with' : 'without'} a caller token`, async ({
      context, page, baseURL,
    }) => {
      const providers = Object.fromEntries(Object.entries(models).map(([providerId, model]) => [providerId, {
        providerId, displayName: providerId, defaultModelId: model, allowedModels: [model],
        configured: providerId === 'gemini', callerAuthOpen: true, hasServerCredential: providerId === 'gemini',
        authorizedEndpointEnabled: providerId === 'gemini', reachabilityStatus: 'unverified',
        lastSuccessfulRequestIso: null, authMechanism: 'server-env', setupRequirementNote: 'Synthetic only',
        fallbackModeLabel: 'Manual Packet Exchange', costOrBillingDisclosure: 'Mock only',
      }]));
      const unexpected: string[] = [];
      await context.route('**/*', route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === baseURL && req.method() === 'GET') {
          if (!url.pathname.startsWith('/api/')) return route.continue();
          if (url.pathname === '/api/ai-review/status') return route.fulfill({ json: { providers } });
          if (url.pathname === '/api/ai-auth/chatgpt/status') return route.fulfill({ json: {
            ok: true, accounts: [], localRuntimeEnabled: true, localUsePathAvailable: true,
            connection: {
              authenticated: true, planUsageEnabled: true, accountRef: 'synthetic-only', credentialEpoch: 2,
              selectedModelId: 'synthetic-plan', models: [{ id: 'synthetic-plan', displayName: 'Test model' }],
            },
          } });
        }
        unexpected.push(req.method() + ' ' + url.pathname);
        return route.abort();
      });
      const id = (name: string) => page.getByTestId(name);
      await page.goto('/settings');
      await id('settings-section-ai-connection-settings').click();
      if (withCaller) await id('ai-caller-access-token-input').fill('synthetic-caller');
      await page.getByRole('link', { name: workspace, exact: true }).click();

      const saved = workspace === 'Lexicon';
      if (saved) {
        await page.getByRole('button', { name: 'New concept' }).click();
        await page.locator('#editor-text-input').fill('CD4+');
        await page.getByRole('button', { name: 'Preview change' }).click();
        await page.getByRole('button', { name: 'Approve and save' }).click();
        await expect(id('lexicon-concept-row')).toHaveCount(1);
        await id('lexicon-tab-ai-review').click();
        await id('saved-review-scope-select').selectOption('explicit-all');
      } else {
        await id('import-mode-staging-collections-btn').click();
        await id('staging-create-collection-input').fill('Synthetic readiness case');
        await id('staging-create-collection-btn').click();
        await id('staging-load-g04-cases-btn').click();
        await id('staging-import-append-btn').click();
        await id('staging-ai-scope-select').selectOption('all-valid');
      }

      const prefix = saved ? 'saved-review' : 'staging-ai';
      const selector = id(prefix + '-provider-select');
      const consent = id(prefix + '-consent-checkbox');
      const send = id(saved ? 'saved-review-run-ai-btn' : 'staging-ai-execute-btn');
      await expect(id(prefix + '-provider-status')).toContainText('synthetic-plan');
      for (const mode of ['chatgpt-siwc:chatgpt-plan', 'gemini', 'chatgpt-siwc:api-key']) {
        await selector.selectOption(mode);
        await expect(consent).not.toBeChecked();
        await consent.check();
        await expect(send).toBeEnabled({ enabled: withCaller && mode !== 'chatgpt-siwc:api-key' });
      }
      expect(unexpected).toEqual([]);
    });
  }
}
