import { expect, test, type Request } from '@playwright/test';
import { digest } from '../../src/domain/changes';

const models = {
  'manual-packet': 'local-scientific-prioritizer-v1',
  gemini: 'gemini-3.5-flash-lite',
  'chatgpt-siwc': 'gpt-6-luna',
  claude: 'claude-sonnet-4-6',
};
const providers = Object.fromEntries(Object.entries(models).map(([providerId, model]) => [providerId, {
  providerId, displayName: providerId, defaultModelId: model, allowedModels: [model],
  configured: providerId === 'gemini', callerAuthOpen: true, hasServerCredential: providerId === 'gemini',
  authorizedEndpointEnabled: providerId === 'gemini', reachabilityStatus: 'unverified',
  lastSuccessfulRequestIso: null, authMechanism: 'server-env', setupRequirementNote: 'Synthetic only',
  fallbackModeLabel: 'Manual Packet Exchange', costOrBillingDisclosure: 'Mock only',
}]));

test('W3-E1 Studio sends only the consented excerpt and selected terminology and renders a read-only advisory', async ({
  page, context, baseURL,
}) => {
  const manuscript = 'This specimen is fictional. ' + 'Sample material. '.repeat(80) + 'PRIVATE_SUFFIX';
  const token = 'SYNTHETIC_CALLER_NOT_A_SECRET';
  const payload = {
    provider: 'gemini', modelId: models.gemini, mode: 'single-document',
    sourceLanguage: 'en', declaredSection: 'methods', passageText: manuscript.slice(0, 1200),
    focusedSpan: null,
    scopedConcepts: [{
      conceptId: 'syn-c-enamel', preferredLabel: 'dental enamel',
      expressions: ['dental enamel', 'diş minesi'], protectedByAssertion: false,
    }],
  };
  // The v1 digest includes null bilingual fields, while the single-document wire payload omits them.
  const digestVersion = 'studio-advisory-v1';
  const payloadDigest = await digest({ ...payload, digestVersion, targetLanguage: null, targetPassageText: null });
  const unexpected: string[] = [];
  const requests: Request[] = [];
  const byId = (id: string) => page.getByTestId(id);
  const canonical = () => page.evaluate(async () => {
    // The UI session uses an in-memory example termbase. Inspect all stores in the saved library.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('termforge-library-v1');
      open.onupgradeneeded = () => open.transaction?.abort();
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const names = Array.from(db.objectStoreNames);
      const tx = db.transaction(names, 'readonly');
      return await Promise.all(names.map(name => new Promise<{ name: string; records: unknown[] }>((resolve, reject) => {
        const read = tx.objectStore(name).getAll();
        read.onsuccess = () => resolve({ name, records: read.result });
        read.onerror = () => reject(read.error);
      })));
    } finally {
      db.close();
    }
  });

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === baseURL && req.method() === 'GET') {
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname === '/api/ai-review/status') return route.fulfill({ json: { providers } });
      if (url.pathname === '/api/ai-auth/chatgpt/status') {
        return route.fulfill({ json: {
          ok: true, connection: null, accounts: [], localRuntimeEnabled: false, localUsePathAvailable: false,
        } });
      }
    }
    if (req.url() === baseURL + '/api/writing-qa/advisory' && req.method() === 'POST') {
      requests.push(req);
      return route.fulfill({ json: {
        ok: true, payloadDigest,
        advisory: {
          schemaVersion: 1, provider: 'gemini', modelId: models.gemini,
          advisoryOnly: true, autoRewriteForbidden: true,
          items: [{
            advisoryId: 'fixture', focusSurface: 'specimen', groundedConceptId: null,
            status: 'register-advisory', explanation: 'Mock note for synthetic terminology review.',
            optionalSuggestedPhrasing: 'the sample', autoRewriteApplied: false,
          }],
        },
      } });
    }
    unexpected.push(req.method() + ' ' + url.pathname);
    await route.abort();
  });

  await page.goto('/writing-qa');
  const editor = byId('qa-single-textarea');
  await expect(byId('qa-termbase-badge')).toContainText('0 expressions');
  const before = await canonical();
  expect(before.find(store => store.name === 'concepts')?.records).toEqual([]);
  await byId('toggle-synthetic-termbase-btn').click();
  await expect(byId('qa-termbase-badge')).toContainText('Example terminology');
  await editor.fill(manuscript);
  await byId('run-qa-btn').click();
  await byId('studio-local-context-query-input').fill('dental enamel synthetic scaffold');
  const enamel = byId('studio-select-extra-concept-syn-c-enamel');
  const scaffold = byId('studio-select-extra-concept-syn-c-scaffold');
  await expect(enamel).toBeVisible();
  await expect(scaffold).toBeVisible();
  await expect(scaffold).not.toBeChecked();
  await byId('toggle-studio-llm-advisory-btn').click();
  await byId('studio-manage-ai-connections-btn').click();
  await byId('ai-caller-access-token-input').fill(token);
  const consent = byId('studio-llm-consent-checkbox');
  const send = byId('request-studio-llm-advisory-btn');
  const preview = byId('studio-llm-payload-preview');
  const hash = byId('studio-llm-payload-digest');
  await expect(hash).toHaveText(/\b[a-f0-9]{64}\b/);
  await expect(preview).not.toContainText('dental enamel');
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(requests).toHaveLength(0);

  // Editing the outbound selection must revoke consent for the prior preview.
  await consent.check();
  await expect(send).toBeEnabled();
  await enamel.check();
  await expect(byId('studio-term-outbound-badge-syn-c-enamel')).toBeVisible();
  await expect(byId('studio-term-outbound-badge-syn-c-scaffold')).toHaveCount(0);
  await expect(hash).toContainText(payloadDigest);
  await expect(preview).toContainText('dental enamel [dental enamel, diş minesi]');
  await expect(preview).toContainText(payload.passageText);
  await expect(preview).not.toContainText('synthetic scaffold');
  await expect(preview).not.toContainText('PRIVATE_SUFFIX');
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(requests).toHaveLength(0);
  await consent.check();
  await expect(send).toBeEnabled();
  expect(requests).toHaveLength(0);
  await send.click();

  const results = byId('studio-llm-advisory-results');
  await expect(results).toContainText('Grounded Advisory Notes (1) · gemini-3.5-flash-lite');
  await expect(results).toContainText('Read-only · Auto-rewrite forbidden');
  await expect(results).toContainText('specimen');
  await expect(results).toContainText('Advisory phrasing: the sample');
  await expect(results).toContainText('Mock note for synthetic terminology review.');
  await expect(editor).toHaveValue(manuscript);
  expect(await canonical()).toEqual(before);
  expect(requests).toHaveLength(1);
  expect(requests[0].headers()['x-termforge-ai-token']).toBe(token);
  expect(requests[0].postDataJSON()).toEqual({
    payload, consent: { userConsented: true, digestVersion, payloadDigest },
  });
  expect(unexpected).toEqual([]);
});

test('Writing QA revokes consent when the provider closes and cannot send through an unavailable provider', async ({
  page, context, baseURL,
}) => {
  let callerAuthOpen = true;
  const unexpected: string[] = [];
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === baseURL && req.method() === 'GET') {
      if (!url.pathname.startsWith('/api/')) return route.continue();
      if (url.pathname === '/api/ai-review/status') {
        const gemini = { ...providers.gemini, callerAuthOpen, authorizedEndpointEnabled: callerAuthOpen };
        return route.fulfill({ json: { providers: { ...providers, gemini } } });
      }
      if (url.pathname === '/api/ai-auth/chatgpt/status') {
        return route.fulfill({ json: {
          ok: true, connection: null, accounts: [], localRuntimeEnabled: false, localUsePathAvailable: false,
        } });
      }
    }
    unexpected.push(req.method() + ' ' + url.pathname);
    await route.abort();
  });

  const byId = (id: string) => page.getByTestId(id);
  await page.goto('/writing-qa');
  await expect(byId('qa-termbase-badge')).toContainText('0 expressions');
  await byId('qa-single-textarea').fill('This specimen is fictional.');
  await byId('run-qa-btn').click();
  await byId('toggle-studio-llm-advisory-btn').click();
  await byId('studio-manage-ai-connections-btn').click();
  await byId('ai-caller-access-token-input').fill('SYNTHETIC_CALLER_NOT_A_SECRET');
  const consent = byId('studio-llm-consent-checkbox');
  const send = byId('request-studio-llm-advisory-btn');
  const refresh = byId('ai-refresh-provider-status-btn');
  await consent.check();
  await expect(send).toBeEnabled();

  callerAuthOpen = false;
  await refresh.click();
  await expect(send).toBeDisabled();
  await expect(consent).not.toBeChecked();
  await expect(consent).toBeDisabled();
  await expect(byId('studio-llm-gated-notice')).toBeVisible();

  callerAuthOpen = true;
  await refresh.click();
  await expect(consent).toBeEnabled();
  await expect(consent).not.toBeChecked();
  await expect(send).toBeDisabled();
  await consent.check();
  await expect(send).toBeEnabled();

  await byId('studio-advisory-provider-select').selectOption('claude');
  await expect(byId('studio-llm-gated-notice')).toBeVisible();
  await expect(byId('studio-llm-payload-digest')).toHaveText(/\b[a-f0-9]{64}\b/);
  await expect(consent).toBeDisabled();
  await expect(send).toBeDisabled();
  expect(unexpected).toEqual([]);
});
