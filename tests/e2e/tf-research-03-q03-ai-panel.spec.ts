import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { build, type Plugin } from 'vite';
import type { Q03ContextSpec, Q03MountedHandle } from '../browser/tf-research-03-q03-ai-panel-harness';

declare global {
  interface Window {
    __q03Mount?: Q03MountedHandle;
    __q03PendingLocal?: Array<{
      id: number;
      params: unknown;
      release: () => Promise<void>;
      reject: (err: Error) => void;
    }>;
    __q03PendingPlan?: Array<{
      id: number;
      params: unknown;
      release: () => Promise<void>;
      reject: (err: Error) => void;
    }>;
  }
}

async function bundleQ03Harness(): Promise<string> {
  const root = process.cwd();
  const realDiscoverAiReviewPath = path.resolve(root, 'src/application/discover-ai-review.ts');
  const proxyId = '\0q03-discover-ai-review-proxy';

  const q03Plugin: Plugin = {
    name: 'q03-harness-plugin',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (source === '@huggingface/transformers') {
        return '\0q03-forbidden-transformers';
      }
      if (importer === proxyId) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      if (resolved?.id === realDiscoverAiReviewPath) {
        return proxyId;
      }
      return null;
    },
    load(id) {
      if (id === '\0q03-forbidden-transformers') {
        return 'export {};';
      }
      if (id === proxyId) {
        const target = JSON.stringify(realDiscoverAiReviewPath);
        return `
import * as realMod from ${target};
export * from ${target};
export async function runCompleteLocalRuleReview(params) {
  const gate = typeof window !== 'undefined' ? window.__q03LocalReviewGate : null;
  if (gate && typeof gate.intercept === 'function') {
    return gate.intercept(() => realMod.runCompleteLocalRuleReview(params), params);
  }
  return realMod.runCompleteLocalRuleReview(params);
}
export async function buildDiscoverAiReviewPacketPlan(params) {
  const gate = typeof window !== 'undefined' ? window.__q03PacketPlanGate : null;
  if (gate && typeof gate.intercept === 'function') {
    return gate.intercept(() => realMod.buildDiscoverAiReviewPacketPlan(params), params);
  }
  return realMod.buildDiscoverAiReviewPacketPlan(params);
}
`;
      }
      return null;
    },
  };

  const result = await build({
    configFile: false,
    mode: 'production',
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    oxc: {
      jsx: {
        runtime: 'automatic',
        development: false,
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(root, 'src'),
      },
    },
    plugins: [q03Plugin],
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/tf-research-03-q03-ai-panel-harness.tsx'),
        formats: ['iife'],
        name: 'TermForgeQ03Harness',
        fileName: () => 'q03-harness.js',
      },
    },
  });

  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected RollupOutput');
  const chunk = output.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing Q03 harness chunk');
  return chunk.code;
}

const SYNTHETIC_STATUS_UNCONFIGURED = {
  providers: {
    'manual-packet': {
      providerId: 'manual-packet',
      displayName: 'Manual Packet Exchange',
      configured: true,
      callerAuthOpen: true,
      hasServerCredential: false,
      authorizedEndpointEnabled: false,
      reachabilityStatus: 'local-offline',
      lastSuccessfulRequestIso: null,
      authMechanism: 'manual',
      defaultModelId: 'local-rule-v1',
      allowedModels: ['local-rule-v1'],
      setupRequirementNote: 'Offline packet workflow',
      fallbackModeLabel: 'Local Rule Review',
      costOrBillingDisclosure: 'No billing',
    },
    gemini: {
      providerId: 'gemini',
      displayName: 'Google Gemini',
      configured: false,
      callerAuthOpen: true,
      hasServerCredential: false,
      authorizedEndpointEnabled: false,
      reachabilityStatus: 'auth-or-config-missing',
      lastSuccessfulRequestIso: null,
      authMechanism: 'server-env',
      defaultModelId: 'gemini-2.5-flash',
      allowedModels: ['gemini-2.5-flash'],
      setupRequirementNote: 'Configure GEMINI_API_KEY',
      fallbackModeLabel: 'Manual Packet Exchange',
      costOrBillingDisclosure: 'API billed',
    },
    'chatgpt-siwc': {
      providerId: 'chatgpt-siwc',
      displayName: 'OpenAI ChatGPT',
      configured: false,
      callerAuthOpen: true,
      hasServerCredential: false,
      authorizedEndpointEnabled: false,
      reachabilityStatus: 'auth-or-config-missing',
      lastSuccessfulRequestIso: null,
      authMechanism: 'oauth-or-key',
      defaultModelId: 'gpt-4o-mini',
      allowedModels: ['gpt-4o-mini'],
      setupRequirementNote: 'Connect ChatGPT',
      fallbackModeLabel: 'Manual Packet Exchange',
      costOrBillingDisclosure: 'Plan or API',
    },
    claude: {
      providerId: 'claude',
      displayName: 'Anthropic Claude',
      configured: false,
      callerAuthOpen: true,
      hasServerCredential: false,
      authorizedEndpointEnabled: false,
      reachabilityStatus: 'auth-or-config-missing',
      lastSuccessfulRequestIso: null,
      authMechanism: 'server-env',
      defaultModelId: 'claude-3-5-sonnet-latest',
      allowedModels: ['claude-3-5-sonnet-latest'],
      setupRequirementNote: 'Configure ANTHROPIC_API_KEY',
      fallbackModeLabel: 'Manual Packet Exchange',
      costOrBillingDisclosure: 'API billed',
    },
  },
  embeddings: {
    configured: false,
    disabledByPolicy: true,
    reachabilityStatus: 'local-offline',
    lastSuccessfulRequestIso: null,
    modelId: 'local-embeddinggemma-2',
    setupRequirementNote: 'Local only',
  },
};

const CONTEXT_A: Q03ContextSpec = {
  runId: 'run-alpha',
  text: 'The periodontal ligament cells and gingival crevicular fluid markers were analyzed.',
  surfaces: ['periodontal ligament', 'gingival crevicular fluid'],
  libraryGeneration: '00000000-0000-4000-8000-0000000000a1',
  libraryRevision: 1,
  sourceLanguage: 'en',
  researchField: 'Periodontology',
};

const CONTEXT_B: Q03ContextSpec = {
  runId: 'run-beta',
  text: 'Observe alveolar bone resorption around titanium implant.',
  surfaces: ['alveolar bone'],
  libraryGeneration: '00000000-0000-4000-8000-0000000000a1',
  libraryRevision: 2,
  sourceLanguage: 'en',
  researchField: 'Implantology',
};

async function mountHarness(
  page: Page,
  initialSpec: Q03ContextSpec,
  options?: {
    geminiConfigured?: boolean;
    geminiRouteHandler?: (route: import('@playwright/test').Route) => Promise<void>;
    deferLocal?: boolean;
    deferPlanWhenRunId?: string;
    deferAllPlans?: boolean;
  },
) {
  const fixtureUrl = 'http://127.0.0.1:3100/__q03_fixture__.html';
  const unexpected: string[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === fixtureUrl) {
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><div id="fixture-root"></div></body></html>',
      });
      return;
    }
    if (url.endsWith('/api/ai-review/status')) {
      const payload = structuredClone(SYNTHETIC_STATUS_UNCONFIGURED);
      if (options?.geminiConfigured) {
        payload.providers.gemini.configured = true;
        payload.providers.gemini.hasServerCredential = true;
        payload.providers.gemini.authorizedEndpointEnabled = true;
        payload.providers.gemini.reachabilityStatus = 'unverified';
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
      return;
    }
    if (url.endsWith('/api/ai-auth/chatgpt/status')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, connection: null }),
      });
      return;
    }
    if (url.endsWith('/api/ai-review/gemini') && options?.geminiRouteHandler) {
      await options.geminiRouteHandler(route);
      return;
    }
    unexpected.push(url);
    await route.abort();
  });

  await page.goto(fixtureUrl);
  const bundleCode = await bundleQ03Harness();

  await page.evaluate(
    ({ deferLocal, deferPlanWhenRunId, deferAllPlans }) => {
      window.__q03PendingLocal = [];
      window.__q03PendingPlan = [];

      if (deferLocal) {
        window.__q03LocalReviewGate = {
          intercept: (realCall, params) =>
            new Promise((resolve, reject) => {
              const id = (window.__q03PendingLocal?.length ?? 0) + 1;
              window.__q03PendingLocal!.push({
                id,
                params,
                release: async () => {
                  try {
                    resolve(await realCall());
                  } catch (e) {
                    reject(e);
                  }
                },
                reject,
              });
            }),
        };
      }

      if (deferPlanWhenRunId || deferAllPlans) {
        window.__q03PacketPlanGate = {
          intercept: (realCall, params) => {
            const runId = (params as { run?: { id?: string } })?.run?.id;
            if (!deferAllPlans && runId !== deferPlanWhenRunId) {
              return realCall();
            }
            return new Promise((resolve, reject) => {
              const id = (window.__q03PendingPlan?.length ?? 0) + 1;
              window.__q03PendingPlan!.push({
                id,
                params,
                release: async () => {
                  try {
                    resolve(await realCall());
                  } catch (e) {
                    reject(e);
                  }
                },
                reject,
              });
            });
          },
        };
      }
    },
    {
      deferLocal: Boolean(options?.deferLocal),
      deferPlanWhenRunId: options?.deferPlanWhenRunId,
      deferAllPlans: Boolean(options?.deferAllPlans),
    },
  );

  await page.addScriptTag({ content: bundleCode });
  await page.evaluate((spec) => {
    window.__q03Mount = window.TermForgeQ03Harness!.mount(spec);
  }, initialSpec);

  await expect(page.getByTestId('discover-ai-review-panel')).toBeVisible({ timeout: 10000 });
  return { unexpected, errors };
}

test('Discover retry consent covers only the uncertain packets present at that launch', async ({ page }) => {
  const sent: string[] = [];
  let releaseSecond!: () => void;
  const secondPacket = new Promise<void>(resolve => { releaseSecond = resolve; });
  const { errors, unexpected } = await mountHarness(page, CONTEXT_A, {
    geminiConfigured: true,
    geminiRouteHandler: async route => {
      const { packet } = route.request().postDataJSON();
      sent.push(packet.candidateGroups[0].displaySurface);
      if (sent.length === 2) await secondPacket;
      await route.abort('timedout');
    },
  });
  await page.evaluate(() => window.__q03Mount!.setCallerToken('synthetic-session-token'));
  await page.getByTestId('ai-review-provider-select').selectOption('gemini');
  await page.getByTestId('ai-review-packet-cap-select').selectOption('1');
  await expect(page.getByTestId('ai-review-packet-batch-list')).toContainText('Packet 2');
  await page.getByTestId('ai-review-consent-checkbox').check();
  const send = page.getByTestId('invoke-external-ai-provider-btn');
  const acknowledge = page.getByTestId('ai-review-unknown-retry-consent-checkbox');
  const retry = page.getByTestId('ai-review-retry-unknown-btn');

  // A timed out. Acknowledge its retry, but choose ordinary resume to send only B.
  await send.click();
  await acknowledge.check();
  await expect(retry).toBeEnabled();
  await send.click();
  await expect.poll(() => sent).toEqual(CONTEXT_A.surfaces);
  try {
    await expect(acknowledge).not.toBeChecked();
    await expect(acknowledge).toBeDisabled();
  } finally {
    releaseSecond();
  }

  // B also timed out. No earlier acknowledgement authorizes this new set.
  await expect(acknowledge).toBeEnabled();
  await expect(acknowledge).not.toBeChecked();
  await expect(retry).toBeDisabled();
  await send.click();
  await expect(send).toBeEnabled();
  expect(sent).toEqual(CONTEXT_A.surfaces);
  await acknowledge.check();
  await retry.click();
  await expect.poll(() => sent).toEqual([...CONTEXT_A.surfaces, CONTEXT_A.surfaces[0]]);
  await expect(acknowledge).toBeEnabled();
  await expect(acknowledge).not.toBeChecked();
  await expect(retry).toBeDisabled();
  expect(errors).toEqual([]);
  expect(unexpected).toEqual([]);
});

for (const action of ['closing the drawer', 'unchecking consent']) {
  test(`Discover stops after the current packet on ${action} and requires fresh consent`, async ({ page }) => {
    const sent: string[] = [];
    let release!: () => void;
    const firstPacket = new Promise<void>(resolve => { release = resolve; });
    const { errors, unexpected } = await mountHarness(page, CONTEXT_A, {
      geminiConfigured: true,
      geminiRouteHandler: async route => {
        const { packet } = route.request().postDataJSON();
        const group = packet.candidateGroups[0];
        sent.push(group.displaySurface);
        if (sent.length === 1) await firstPacket;
        if (sent.length === 2) {
          await route.abort('timedout');
          return;
        }
        await route.fulfill({ json: {
          ok: true, configured: true, providerId: 'gemini', modelId: 'gemini-2.5-flash',
          rawResponseJson: JSON.stringify({
            schemaVersion: packet.schemaVersion, packetDigest: packet.packetDigest,
            providerId: 'gemini', modelId: 'gemini-2.5-flash', generatedAtIso: '2026-12-08T12:00:00.000Z',
            groupRecommendations: [{
              groupKey: group.groupKey, recommendedAction: 'approve-create-concept',
              suggestedSurface: group.displaySurface, suggestedRole: 'preferred', rationale: 'Synthetic term.',
            }],
            missingTerms: [], relationProposals: [],
          }),
        } });
      },
    });
    await page.evaluate(() => window.__q03Mount!.setCallerToken('synthetic-session-token'));
    await page.getByTestId('ai-review-provider-select').selectOption('gemini');
    await page.getByTestId('ai-review-packet-cap-select').selectOption('1');
    await expect(page.getByTestId('ai-review-packet-batch-list')).toContainText('Packet 2');
    const consent = page.getByTestId('ai-review-consent-checkbox');
    const send = page.getByTestId('invoke-external-ai-provider-btn');
    const toggle = page.getByTestId('q03-toggle-drawer');
    await consent.check();
    await send.click();
    await expect.poll(() => sent.length).toBe(1);
    if (action === 'closing the drawer') await toggle.click();
    else await consent.uncheck();
    await expect(consent).not.toBeChecked();
    release();
    await expect(send).toBeEnabled();
    if (action === 'closing the drawer') await toggle.click();

    expect(sent).toEqual([CONTEXT_A.surfaces[0]]);
    await expect(page.getByTestId('ai-review-status-breakdown')).toContainText('Succeeded: 1');
    const resume = page.getByTestId('ai-review-continue-remaining-btn');
    await resume.click();
    await expect(page.getByTestId('ai-review-error-banner')).toBeVisible();
    expect(sent).toHaveLength(1);
    await consent.check();
    await resume.click();
    await expect(page.getByTestId('ai-review-unknown-retry-box')).toBeVisible();
    expect(sent).toEqual(CONTEXT_A.surfaces);
    await consent.uncheck();
    await consent.check();
    await expect(page.getByTestId('ai-review-retry-unknown-btn')).toBeDisabled();
    await send.click();
    await expect(send).toBeEnabled();
    expect(sent).toEqual(CONTEXT_A.surfaces);
    expect(errors).toEqual([]);
    expect(unexpected).toEqual([]);
  });
}

test('Q03 UI-01a: handleRunLocalPrioritizer ignores stale completion across run/library/target switch, newer review, and unmount, while succeeding in same context and hidden drawer', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const env = await mountHarness(page, CONTEXT_A, { deferLocal: true });

  // Wait for Context A plan to settle
  await expect(page.getByTestId('ai-review-packet-summary')).toContainText('2');
  await expect(page.getByTestId('ai-review-scope-total')).toContainText('2');

  // Start deferred local rule review under Context A
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(1);

  // Switch context -> Context B (different runId, text, and libraryRevision)
  await page.evaluate((nextSpec) => {
    window.__q03Mount!.switchContext(nextSpec);
  }, CONTEXT_B);

  await expect(page.getByTestId('ai-review-scope-total')).toContainText('1');
  await expect(page.getByTestId('ai-review-packet-summary')).toContainText('1');

  // Resolve Context A's stale local review AFTER Context B took effect
  await page.evaluate(async () => {
    await window.__q03PendingLocal![0]!.release();
  });

  // Give React a moment to process any flushed state updates
  await page.waitForTimeout(150);

  // MUST NOT publish Context A's results or status banner under Context B
  await expect(page.getByTestId('ai-review-status-banner')).toHaveCount(0);
  await expect(page.getByTestId('shared-terminology-review-workbench')).toHaveCount(0);
  await expect(page.getByTestId('ai-review-recommendations-table')).toHaveCount(0);
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('0 reviewed');

  // Now test same runId with eligible target change while local review is pending
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(2);

  await page.evaluate((nextSpec) => {
    window.__q03Mount!.switchContext(nextSpec);
  }, {
    ...CONTEXT_A,
    runId: CONTEXT_B.runId, // same runId, different eligible target surfaces!
    text: 'Implant surface osseointegration and alveolar bone.',
    surfaces: ['alveolar bone', 'osseointegration'],
    libraryRevision: CONTEXT_B.libraryRevision,
  });

  await expect(page.getByTestId('ai-review-scope-total')).toContainText('2');
  await page.evaluate(async () => {
    await window.__q03PendingLocal![1]!.release();
  });
  await page.waitForTimeout(150);
  await expect(page.getByTestId('ai-review-status-banner')).toHaveCount(0);
  await expect(page.getByTestId('shared-terminology-review-workbench')).toHaveCount(0);

  // Test two concurrent local reviews in same context: #4 finishes AFTER #3, or #3 stale after #4 already finished
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(3);
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(4);

  // Resolve newer (#4) while closing/hiding the collapsible drawer (hidden, NOT unmounted)
  await page.evaluate(() => window.__q03Mount!.setDrawerHidden(true));
  await page.evaluate(async () => {
    await window.__q03PendingLocal![3]!.release();
  });
  await page.evaluate(() => window.__q03Mount!.setDrawerHidden(false));

  // Hidden-mounted same-context completion MUST succeed and stay visible when reopened!
  await expect(page.getByTestId('ai-review-status-banner')).toContainText('2 eligible candidate groups');
  await expect(page.getByTestId('shared-review-targets-table')).toContainText('osseointegration');

  // Local review marks both unmatched candidates with defaultSelected EN + suitability
  const firstRejectBtn = page.locator('[data-testid^="shared-review-field-reject-"]').first();
  await firstRejectBtn.click();
  await expect(firstRejectBtn).toHaveClass(/btn-primary/);
  await expect(page.getByTestId('ai-review-status-breakdown')).toContainText('Decided: 2');

  await page.evaluate(async () => {
    await window.__q03PendingLocal![2]!.release();
  });
  await page.waitForTimeout(150);

  // Superseded call #3 must NOT clobber decided human decisions!
  await expect(firstRejectBtn).toHaveClass(/btn-primary/);
  await expect(page.getByTestId('ai-review-status-breakdown')).toContainText('Decided: 2');

  // Test library-revision-only change (SAME runId, SAME surfaces, libraryRevision 2 -> 9)
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(5);
  await page.evaluate((nextSpec) => {
    window.__q03Mount!.switchContext(nextSpec);
  }, {
    ...CONTEXT_A,
    runId: CONTEXT_B.runId,
    text: 'Implant surface osseointegration and alveolar bone.',
    surfaces: ['alveolar bone', 'osseointegration'],
    libraryRevision: 9,
  });
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('0 reviewed');
  await page.evaluate(async () => {
    await window.__q03PendingLocal![4]!.release();
  });
  await page.waitForTimeout(150);
  await expect(page.getByTestId('ai-review-status-banner')).toHaveCount(0);
  await expect(page.getByTestId('shared-terminology-review-workbench')).toHaveCount(0);

  // Verify libraryRevision 9 excludes already-covered run-b groups (Ready: 0)
  await expect(page.getByTestId('ai-review-scope-total')).toContainText('0');

  // Switch to a fresh uncovered run before testing stale local #6 vs active manual import
  await page.evaluate((nextSpec) => {
    window.__q03Mount!.switchContext(nextSpec);
  }, {
    ...CONTEXT_A,
    runId: 'run-c-post-import',
    text: 'Implant surface osseointegration and alveolar bone.',
    surfaces: ['alveolar bone', 'osseointegration'],
    libraryRevision: 10,
  });
  await expect(page.getByTestId('ai-review-packet-summary')).toContainText('2');

  // Test stale local review (#6) resolving AFTER a manual imported response is already active
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(6);

  await page.getByRole('button', { name: /Inspect Packet \/ Import Response JSON/i }).click();
  const inspectorJson = await page
    .getByTestId('ai-review-packet-inspector')
    .locator('textarea[readonly]')
    .inputValue();
  const currentPacket = JSON.parse(inspectorJson) as {
    schemaVersion: string;
    packetDigest: string;
    candidateGroups: Array<{ groupKey: string; displaySurface: string }>;
  };
  await page.getByTestId('ai-review-import-textarea').fill(
    JSON.stringify({
      schemaVersion: currentPacket.schemaVersion,
      packetDigest: currentPacket.packetDigest,
      providerId: 'manual-packet',
      modelId: 'imported-wins-test',
      generatedAtIso: '2026-12-08T12:00:00.000Z',
      summaryNote: 'Imported manual response wins',
      groupRecommendations: currentPacket.candidateGroups.map((g) => ({
        groupKey: g.groupKey,
        recommendedAction: 'approve-create-concept',
        suggestedSurface: g.displaySurface,
        suggestedRole: 'preferred',
        suitabilityClassification: 'suitable',
        rationale: 'Manual import authority',
      })),
      missingTerms: [],
      relationProposals: [],
    }),
  );
  await page.getByTestId('import-ai-review-response-btn').click();
  await expect(page.getByTestId('ai-review-status-banner')).toContainText(
    '2 group recommendations for packet 1 of 1',
  );

  // Now resolve stale local review #6 -> MUST NOT overwrite the active manual import!
  await page.evaluate(async () => {
    await window.__q03PendingLocal![5]!.release();
  });
  await page.waitForTimeout(150);
  await expect(page.getByTestId('ai-review-status-banner')).toContainText(
    '2 group recommendations for packet 1 of 1',
  );

  // Test true unmount guard while local review (#7) is pending
  const relationCallsBeforeUnmount = await page.evaluate(
    () => window.__q03Mount!.getLogs().proposedRelationsCalls.length,
  );
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingLocal?.length ?? 0)).toBe(7);
  await page.evaluate(() => window.__q03Mount!.unmountPanelOnly());
  await expect(page.getByTestId('discover-ai-review-panel')).toHaveCount(0);

  await page.evaluate(async () => {
    await window.__q03PendingLocal![6]!.release();
  });
  await page.waitForTimeout(150);

  const relationCallsAfterUnmount = await page.evaluate(
    () => window.__q03Mount!.getLogs().proposedRelationsCalls.length,
  );
  expect(relationCallsAfterUnmount).toBe(relationCallsBeforeUnmount);
  expect(env.unexpected).toEqual([]);
  expect(env.errors).toEqual([]);
});

test('Q03 UI-01b: handleImportResponseJson resists deferred refreshPacketPlan race, stale active plan across context switch, digest mismatch, and supports same-context partial import with omitted groups', async ({
  page,
}) => {
  test.setTimeout(90_000);
  // First verify Scenario 1: packetPlan === null while deferred refreshPacketPlan runs inside handleImportResponseJson
  const env = await mountHarness(page, CONTEXT_A, { deferAllPlans: true });

  // Initial mount triggers authoritativeEvaluationContextKey + eligibleGroupsKey effects.
  await expect.poll(() => page.evaluate(() => window.__q03PendingPlan?.length ?? 0)).toBeGreaterThanOrEqual(2);

  // Release initial plans briefly so we can capture the exact real Packet JSON for Context A and inspect it
  await page.evaluate(async () => {
    for (const item of window.__q03PendingPlan ?? []) {
      await item.release();
    }
    window.__q03PendingPlan = [];
  });
  await expect(page.getByTestId('ai-review-packet-summary')).toContainText('2');

  await page.getByRole('button', { name: /Inspect Packet \/ Import Response JSON/i }).click();
  const packetJsonTextA = await page
    .getByTestId('ai-review-packet-inspector')
    .locator('textarea[readonly]')
    .inputValue();
  const packetA = JSON.parse(packetJsonTextA) as {
    schemaVersion: string;
    packetDigest: string;
    candidateGroups: Array<{ groupKey: string; displaySurface: string }>;
  };
  expect(packetA.candidateGroups).toHaveLength(2);

  // Positive control 1: Mismatching packetDigest rejects safely with zero ledger/review/canonical side-effects
  await page.getByTestId('ai-review-import-textarea').fill(
    JSON.stringify({
      schemaVersion: packetA.schemaVersion,
      packetDigest: 'deadbeef00000000',
      providerId: 'manual-packet',
      modelId: 'test',
      generatedAtIso: '2026-12-08T12:00:00.000Z',
      summaryNote: 'Bad digest',
      groupRecommendations: [],
      missingTerms: [],
      relationProposals: [],
    }),
  );
  await page.getByTestId('import-ai-review-response-btn').click();
  await expect(page.getByTestId('ai-review-error-banner')).toContainText(/digest/i);
  await expect(page.getByTestId('shared-terminology-review-workbench')).toHaveCount(0);

  // Positive control 2: Valid same-context import omitting 1 of 2 candidate groups
  const validPartialResponseA = {
    schemaVersion: packetA.schemaVersion,
    packetDigest: packetA.packetDigest,
    providerId: 'manual-packet',
    modelId: 'external-manual-test',
    generatedAtIso: '2026-12-08T12:00:00.000Z',
    summaryNote: 'Only 1 of 2 groups reviewed',
    groupRecommendations: [
      {
        groupKey: packetA.candidateGroups[0]!.groupKey,
        recommendedAction: 'approve-create-concept',
        suggestedSurface: packetA.candidateGroups[0]!.displaySurface,
        suggestedRole: 'preferred',
        suitabilityClassification: 'suitable',
        rationale: 'Valid anatomical term',
      },
    ],
    missingTerms: [],
    relationProposals: [],
  };
  await page.getByTestId('ai-review-import-textarea').fill(JSON.stringify(validPartialResponseA));
  await page.getByTestId('import-ai-review-response-btn').click();

  await expect(page.getByTestId('ai-review-status-banner')).toContainText(
    '1 group recommendations for packet 1 of 1 (1 omitted group(s) not marked reviewed)',
  );
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('1 reviewed');
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('1 excluded / cancelled');
  await expect(page.getByTestId('ai-review-status-breakdown')).toContainText('Partial');
  await expect(page.getByTestId('ai-review-recommendations-table')).toContainText(
    packetA.candidateGroups[0]!.displaySurface,
  );
  await expect(page.getByTestId('ai-review-recommendations-table')).not.toContainText(
    packetA.candidateGroups[1]!.displaySurface,
  );

  // Zero canonical / cart writes happened on import
  const logsAfterImport = await page.evaluate(() => window.__q03Mount!.getLogs());
  expect(logsAfterImport.stageOrProposeCalls).toEqual([]);
  expect(logsAfterImport.proposeBatchesCalls).toBe(0);
  expect(logsAfterImport.proposePayloadCalls).toBe(0);

  // Now Scenario 2 (CRITICAL STALE-PLAN RACE):
  // Switch Context A -> Context B WITH THE SAME libraryGeneration & libraryRevision while Context B's plan is deferred!
  // During the switch, old Context A's `packetPlan` might still be in React state OR `packetPlan` becomes null while Context B's plan builds.
  const CONTEXT_B_SAME_SNAPSHOT: Q03ContextSpec = {
    ...CONTEXT_B,
    libraryRevision: CONTEXT_A.libraryRevision,
    // Even reuse a surface key if desired, or normal surface:
    text: 'The periodontal ligament cells and alveolar bone in implant bed.',
    surfaces: ['periodontal ligament', 'alveolar bone'],
  };

  await page.evaluate((nextSpec) => {
    window.__q03Mount!.switchContext(nextSpec);
  }, CONTEXT_B_SAME_SNAPSHOT);

  // Wait for Context B's refreshPacketPlan(s) to start & pause on the deferred gate
  await expect.poll(() => page.evaluate(() => window.__q03PendingPlan?.length ?? 0)).toBeGreaterThanOrEqual(1);
  const countBeforeImport = await page.evaluate(() => window.__q03PendingPlan?.length ?? 0);

  // Before Context B's plan resolves, paste Context A's JSON (still matching Context A's old packetDigest!) and click Import!
  await page.getByTestId('ai-review-import-textarea').fill(JSON.stringify(validPartialResponseA));
  await page.getByTestId('import-ai-review-response-btn').click();

  // Resolve pending plan builds
  await expect.poll(() => page.evaluate(() => window.__q03PendingPlan?.length ?? 0)).toBeGreaterThanOrEqual(countBeforeImport);
  await page.evaluate(async () => {
    for (const item of window.__q03PendingPlan ?? []) {
      await item.release();
    }
    window.__q03PendingPlan = [];
  });
  await page.waitForTimeout(150);

  // Context B must NOT hold Context A's imported recommendation, status banner, or stale omitted marks!
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('0 reviewed');
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('0 excluded / cancelled');
  await expect(page.getByTestId('ai-review-status-banner')).toHaveCount(0);

  // Scenario 3: Deferred refreshPacketPlan INSIDE handleImportResponseJson when packetPlan === null initially, followed by context switch BEFORE it resolves
  // Force a fresh panel mount with deferred plan so packetPlan starts null!
  await page.evaluate(() => {
    window.__q03Mount!.unmountPanelOnly();
    window.__q03PendingPlan = [];
  });
  await page.evaluate((spec) => {
    window.__q03Mount!.switchContext(spec);
    window.__q03Mount!.remountPanel();
  }, CONTEXT_A);
  // Initial useEffects started plan build(s) (pending, so packetPlan === null)
  await expect.poll(() => page.evaluate(() => window.__q03PendingPlan?.length ?? 0)).toBeGreaterThanOrEqual(1);
  const mountPlanCount = await page.evaluate(() => window.__q03PendingPlan?.length ?? 0);

  await page.getByRole('button', { name: /Inspect Packet \/ Import Response JSON/i }).click();
  await page.getByTestId('ai-review-import-textarea').fill(JSON.stringify(validPartialResponseA));
  // Click import while packetPlan === null -> handleImportResponseJson calls await refreshPacketPlan()!
  await page.getByTestId('import-ai-review-response-btn').click();
  await expect.poll(() => page.evaluate(() => window.__q03PendingPlan?.length ?? 0)).toBeGreaterThan(mountPlanCount);
  const importPlanEndIdx = await page.evaluate(() => window.__q03PendingPlan?.length ?? 0);

  // Switch context to CONTEXT_B BEFORE handleImportResponseJson's refreshPacketPlan resolves!
  await page.evaluate((nextSpec) => {
    window.__q03Mount!.switchContext(nextSpec);
  }, CONTEXT_B);
  await expect.poll(() => page.evaluate(() => window.__q03PendingPlan?.length ?? 0)).toBeGreaterThan(importPlanEndIdx);

  // First release Context B's plan(s), then release stale Context A & import plan(s)
  await page.evaluate(async (idx) => {
    const queue = window.__q03PendingPlan ?? [];
    for (let i = idx; i < queue.length; i += 1) {
      await queue[i]!.release();
    }
    for (let i = 0; i < idx; i += 1) {
      await queue[i]!.release();
    }
  }, importPlanEndIdx);
  await page.waitForTimeout(150);

  // Must remain cleanly on Context B with 0 reviewed, NOT Context A's imported result!
  await expect(page.getByTestId('ai-review-scope-total')).toContainText('1');
  await expect(page.getByTestId('ai-review-coverage-bar')).toContainText('0 reviewed');
  await expect(page.getByTestId('ai-review-status-banner')).toHaveCount(0);
  await expect(page.getByTestId('shared-terminology-review-workbench')).toHaveCount(0);

  expect(env.unexpected).toEqual([]);
  expect(env.errors).toEqual([]);
});

test('Q03 M01 & M02 characterization baseline: packet inspector clamping/export/copy/locale and status view states without M01-M06 refactor', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const THREE_GROUP_SPEC: Q03ContextSpec = {
    runId: 'run-char-3',
    text: 'Measured periodontal ligament, gingival crevicular fluid, and alveolar bone changes.',
    surfaces: ['periodontal ligament', 'gingival crevicular fluid', 'alveolar bone'],
    libraryGeneration: '00000000-0000-4000-8000-0000000000c3',
    libraryRevision: 3,
    sourceLanguage: 'en',
    researchField: 'Periodontology',
  };

  let mockGeminiBehavior: 'abort' | 'http400' | 'partial-ok' = 'abort';
  const env = await mountHarness(page, THREE_GROUP_SPEC, {
    geminiConfigured: true,
    geminiRouteHandler: async (route) => {
      if (mockGeminiBehavior === 'abort') {
        await route.abort('timedout');
        return;
      }
      if (mockGeminiBehavior === 'http400') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: false,
            configured: true,
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            errorCode: 'SYNTHETIC_REJECTED',
            errorMessage: 'Synthetic provider rejection',
            outcomeClassification: 'rejected-by-provider',
          }),
        });
        return;
      }
      if (mockGeminiBehavior === 'partial-ok') {
        const reqBody = JSON.parse(route.request().postData() ?? '{}') as {
          packet?: {
            schemaVersion: string;
            packetDigest: string;
            candidateGroups: Array<{ groupKey: string; displaySurface: string }>;
          };
        };
        const pkt = reqBody.packet!;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            configured: true,
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            rawResponseJson: JSON.stringify({
              schemaVersion: pkt.schemaVersion,
              packetDigest: pkt.packetDigest,
              providerId: 'gemini',
              modelId: 'gemini-2.5-flash',
              generatedAtIso: '2026-12-08T12:00:00.000Z',
              summaryNote: 'Synthetic partial packet completion',
              groupRecommendations: pkt.candidateGroups.map((g) => ({
                groupKey: g.groupKey,
                recommendedAction: 'approve-create-concept',
                suggestedSurface: g.displaySurface,
                suggestedRole: 'preferred',
                suitabilityClassification: 'suitable',
                rationale: 'Synthetic mocked completion',
              })),
              missingTerms: [],
              relationProposals: [],
            }),
          }),
        });
        return;
      }
      await route.abort();
    },
  });

  // Set caller token so gemini mode can invoke mocked route for M02 unknown/failed checks
  await page.evaluate(() => window.__q03Mount!.setCallerToken('synthetic-session-token'));

  // Set Groups per Packet = 1 so we get 3 packets
  await page.getByTestId('ai-review-packet-cap-select').selectOption('1');
  await expect(page.getByTestId('ai-review-packet-summary')).toContainText('3');
  await expect(page.getByTestId('ai-review-packet-batch-list')).toContainText('Packet 3');

  // Open M01 Packet Inspector & verify selector, preview, copy, export
  await page.getByRole('button', { name: /Inspect Packet \/ Import Response JSON/i }).click();
  const inspector = page.getByTestId('ai-review-packet-inspector');
  await expect(inspector).toBeVisible();
  const selectEl = page.getByTestId('ai-review-packet-inspector-select');
  await expect(selectEl.locator('option')).toHaveCount(3);

  // Select Packet 3 (index 2)
  await selectEl.selectOption('2');
  const pkt3Json = JSON.parse(await inspector.locator('textarea[readonly]').inputValue()) as {
    packetDigest: string;
    candidateGroups: Array<{ displaySurface: string }>;
  };
  expect(pkt3Json.candidateGroups[0]?.displaySurface).toBe('alveolar bone');
  await expect(page.getByTestId('ai-review-lexicon-context-status')).toContainText('Packet 3/3');

  // Copy prompt button writes prompt + packet 3 JSON to clipboard
  await page.getByRole('button', { name: /Copy Prompt \+ Packet/i }).click();
  await expect(page.getByTestId('ai-review-status-banner')).toContainText('Copied provider prompt + bounded packet 3');
  const clipboard = await page.evaluate(() => window.__q03ClipboardWrites ?? []);
  expect(clipboard).toHaveLength(1);
  expect(clipboard[0]).toContain('alveolar bone');

  // Export Packet JSON button triggers Playwright download event cleanly
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-ai-review-packet-btn').click(),
  ]);
  expect(download.suggestedFilename()).toContain('termforge-ai-review-packet-3-');
  await expect(page.getByTestId('ai-review-status-banner')).toContainText('Exported DiscoverAiReviewPacketV1');

  // Verify M01 clamping on shrink: reduce Target item count to 1 while Packet 3 was selected -> clamps safely to Packet 1
  await page.getByTestId('ai-review-count-preset-1').click();
  await expect(page.getByTestId('ai-review-packet-inspector-select')).toHaveCount(0);
  const clampedJson = JSON.parse(await inspector.locator('textarea[readonly]').inputValue()) as {
    candidateGroups: Array<{ displaySurface: string }>;
  };
  expect(clampedJson.candidateGroups[0]?.displaySurface).toBe('periodontal ligament');

  // Restore All (3) & check M01 TR locale parity observation
  await page.getByTestId('ai-review-count-preset-all').click();
  await expect(page.getByTestId('ai-review-packet-inspector-select')).toBeVisible();
  await page.getByTestId('q03-locale-tr').click();
  await expect(page.getByTestId('import-ai-review-response-btn')).toHaveText(
    'JSON yanıtını doğrula ve kaynakla karşılaştır',
  );
  // Documented current M01 baseline observation: select option text remains EN even under TR locale
  await expect(page.getByTestId('ai-review-packet-inspector-select').locator('option').first()).toContainText(
    'Packet 1 of 3',
  );
  await expect(page.getByTestId('ai-review-status-breakdown')).toContainText('AI İçin Hazır:');
  await page.getByTestId('q03-locale-en').click();

  // M02 Status View baseline:
  // Ready state counts
  const breakdown = page.getByTestId('ai-review-status-breakdown');
  await expect(breakdown).toContainText('Ready: 3');
  await expect(breakdown).toContainText('Queued / Pending: 3');
  await expect(breakdown).toContainText('Succeeded: 0');
  await expect(breakdown).toContainText('Failed: 0');
  await expect(breakdown).toContainText('Unknown / Uncertain: 0');
  await expect(breakdown).toContainText('Committed: 0');

  // External Uncertain ('unknown') path via synthetic mocked route abort -> Unknown Retry Consent Box
  mockGeminiBehavior = 'abort';
  await page.getByTestId('ai-review-provider-select').selectOption('gemini');
  await expect(page.getByTestId('ai-provider-capability-note')).toContainText('Google Gemini');
  await expect(breakdown).not.toContainText('Stale');
  await expect(page.locator('label', { has: page.getByTestId('ai-review-consent-checkbox') })).toContainText('Google Gemini');
  await page.getByTestId('ai-review-consent-checkbox').check();
  await expect(page.getByTestId('ai-review-consent-checkbox')).toBeChecked();
  await page.getByTestId('invoke-external-ai-provider-btn').click();

  await expect(breakdown).toContainText('Unknown / Uncertain: 1');
  await expect(page.getByTestId('ai-review-unknown-retry-box')).toBeVisible();
  await expect(page.getByTestId('ai-review-retry-unknown-btn')).toBeDisabled();
  await page.getByTestId('ai-review-unknown-retry-consent-checkbox').check();
  await expect(page.getByTestId('ai-review-retry-unknown-btn')).toBeEnabled();

  // External Failed path via synthetic mocked HTTP 400 on next pending packet (start-or-resume skips Unknown Packet 1)
  mockGeminiBehavior = 'http400';
  await page.getByTestId('invoke-external-ai-provider-btn').click();
  await expect(breakdown).toContainText('Failed: 1');
  await expect(page.getByTestId('ai-review-retry-failed-btn')).toBeVisible();

  // Retry failed Packet 2 with partial-ok -> Succeeded: 1 (Partial), Failed: 0, Continue Remaining visible!
  mockGeminiBehavior = 'partial-ok';
  await page.getByTestId('ai-review-retry-failed-btn').click();
  await expect(breakdown).toContainText('Succeeded: 1');
  await expect(breakdown).toContainText('Partial');
  await expect(breakdown).toContainText('Failed: 0');
  await expect(page.getByTestId('ai-review-continue-remaining-btn')).toBeVisible();

  // Continue remaining Packet 3 -> Succeeded: 2, Queued / Pending: 0, Unknown / Uncertain: 1
  await page.getByTestId('ai-review-continue-remaining-btn').click();
  await expect(breakdown).toContainText('Succeeded: 2');
  await expect(breakdown).toContainText('Queued / Pending: 0');
  await expect(breakdown).toContainText('Unknown / Uncertain: 1');

  // Switch back to Local Rule Review & verify Local vs External status & Staged -> Pending Commit -> Committed lifecycle
  await page.getByTestId('run-local-ai-review-btn').click();
  await expect(breakdown).toContainText('Succeeded: 3');
  await expect(breakdown).toContainText('Decided: 3');

  // Reset field decisions, accept 1 field decision, & stage to cart -> Staged: 1 in status breakdown
  await page.getByTestId('shared-review-bulk-reset-btn').click();
  await page.locator('[data-testid^="shared-review-field-accept-"]').first().click();
  await page.getByTestId('shared-review-stage-decisions-btn').click();
  await expect(breakdown).toContainText('Staged: 1');

  // Propose batches -> Pending Commit: 1; cancel -> reverts pending commit; propose again & emit receipt -> Committed: 1
  await page.getByTestId('shared-review-apply-decisions-btn').click();
  await expect(breakdown).toContainText('Pending Commit: 1');
  await page.evaluate(() => window.__q03Mount!.emitCanonicalCancelSeq());
  await expect(breakdown).not.toContainText('Pending Commit:');
  await expect(breakdown).toContainText('Committed: 0');

  const firstTargetKey = await page.evaluate(() => {
    const info = window.__q03Mount!.getContextInfo();
    return Object.values(info.groupKeys)[0]!;
  });
  await page.getByTestId('shared-review-apply-decisions-btn').click();
  await expect(breakdown).toContainText('Pending Commit: 1');
  await page.evaluate(
    ([targetKey]) => window.__q03Mount!.emitCanonicalCommitReceipt([targetKey], 4),
    [firstTargetKey],
  );
  await expect(breakdown).toContainText('Committed: 1');
  await expect(page.getByTestId('shared-review-targets-table')).toContainText('Committed (Rev 4)');

  expect(env.unexpected).toEqual([]);
  expect(env.errors).toEqual([]);
});
