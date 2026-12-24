import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type APIResponse, type Response } from '@playwright/test';

const NAVIGABLE_PAGES = [
  '/',
  '/settings',
  '/exchange',
  '/enrichment',
  '/extraction',
  '/library',
  '/phrasebank',
  '/turkish',
  '/writing-qa',
] as const;

function getHeaderValues(
  headersArray: { name: string; value: string }[],
  headerName: string,
): string[] {
  const target = headerName.toLowerCase();
  return headersArray
    .filter((header) => header.name.toLowerCase() === target)
    .map((header) => header.value.trim());
}

async function assertProductionPageHeaders(
  response: Response | APIResponse,
  route: string,
): Promise<void> {
  expect(response.status(), `${route} should return HTTP 200`).toBe(200);
  const headers = 'headersArray' in response ? await response.headersArray() : [];

  expect(getHeaderValues(headers, 'x-frame-options'), `${route} X-Frame-Options`).toEqual([
    'DENY',
  ]);
  expect(
    getHeaderValues(headers, 'content-security-policy'),
    `${route} Content-Security-Policy`,
  ).toEqual(["frame-ancestors 'none'"]);
  expect(
    getHeaderValues(headers, 'x-content-type-options'),
    `${route} X-Content-Type-Options`,
  ).toEqual(['nosniff']);
  expect(
    getHeaderValues(headers, 'referrer-policy'),
    `${route} Referrer-Policy`,
  ).toEqual(['strict-origin-when-cross-origin']);
}

test.describe('Production HTTP security headers (SL-STITCH-SEC-01)', () => {
  test('enforces exact single-value security headers on all navigable App Router pages', async ({
    request,
  }) => {
    for (const route of NAVIGABLE_PAGES) {
      const response = await request.get(route);
      await assertProductionPageHeaders(response, route);
    }
  });

  test('preserves stricter route-specific security policies on /auth/callback and /api/ai-auth/chatgpt/status', async ({
    request,
  }) => {
    const callbackResponse = await request.get('/auth/callback');
    expect(callbackResponse.status()).toBe(403);
    const callbackHeaders = callbackResponse.headersArray();

    expect(getHeaderValues(callbackHeaders, 'referrer-policy')).toEqual(['no-referrer']);
    expect(getHeaderValues(callbackHeaders, 'x-content-type-options')).toEqual(['nosniff']);
    expect(getHeaderValues(callbackHeaders, 'x-frame-options')).toEqual(['DENY']);
    expect(getHeaderValues(callbackHeaders, 'content-security-policy')).toEqual([
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    ]);
    expect(getHeaderValues(callbackHeaders, 'cache-control')).toEqual([
      'no-store, private',
    ]);

    const statusResponse = await request.get('/api/ai-auth/chatgpt/status');
    expect(statusResponse.status()).toBe(200);
    const statusHeaders = statusResponse.headersArray();

    expect(getHeaderValues(statusHeaders, 'referrer-policy')).toEqual(['no-referrer']);
    expect(getHeaderValues(statusHeaders, 'x-content-type-options')).toEqual(['nosniff']);
    expect(getHeaderValues(statusHeaders, 'x-frame-options')).toEqual(['DENY']);
    expect(getHeaderValues(statusHeaders, 'content-security-policy')).toEqual([
      "frame-ancestors 'none'",
    ]);
    expect(getHeaderValues(statusHeaders, 'cross-origin-resource-policy')).toEqual([
      'same-origin',
    ]);
    expect(getHeaderValues(statusHeaders, 'cache-control')).toEqual([
      'no-store, private',
    ]);
  });

  test('preserves ORT runtime JS and WASM response contracts', async ({ request }) => {
    const mjsResponse = await request.get(
      '/api/local-model/ort-runtime/ort-wasm-simd-threaded.mjs',
    );
    expect(mjsResponse.status()).toBe(200);
    const mjsHeaders = mjsResponse.headersArray();
    expect(getHeaderValues(mjsHeaders, 'content-type')).toEqual([
      'application/javascript; charset=utf-8',
    ]);
    expect(getHeaderValues(mjsHeaders, 'cache-control')).toEqual([
      'public, max-age=3600',
    ]);
    expect(getHeaderValues(mjsHeaders, 'x-content-type-options')).toEqual(['nosniff']);

    const wasmResponse = await request.get(
      '/api/local-model/ort-runtime/ort-wasm-simd-threaded.wasm',
    );
    expect(wasmResponse.status()).toBe(200);
    const wasmHeaders = wasmResponse.headersArray();
    expect(getHeaderValues(wasmHeaders, 'content-type')).toEqual(['application/wasm']);
    expect(getHeaderValues(wasmHeaders, 'cache-control')).toEqual([
      'public, max-age=3600',
    ]);
    expect(getHeaderValues(wasmHeaders, 'x-content-type-options')).toEqual(['nosniff']);
  });

  test('blocks unauthorized cross-origin framing in Chromium while top-level navigation succeeds', async ({
    page,
    baseURL,
  }) => {
    const targetOrigin = baseURL ?? 'http://127.0.0.1:3200';

    const fixtureServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Cross-Origin Framing Test Fixture</title></head>
  <body>
    <h1>External Framing Fixture</h1>
    <iframe id="frame-home" src="${targetOrigin}/" width="600" height="400"></iframe>
    <iframe id="frame-settings" src="${targetOrigin}/settings" width="600" height="400"></iframe>
  </body>
</html>`);
    });

    await new Promise<void>((resolve) => {
      fixtureServer.listen(0, '127.0.0.1', () => resolve());
    });

    const address = fixtureServer.address() as AddressInfo;
    const fixtureOrigin = `http://127.0.0.1:${address.port}`;

    try {
      const blockedRequests: string[] = [];
      page.on('requestfailed', (req) => {
        if (req.url().startsWith(targetOrigin)) {
          blockedRequests.push(
            `${req.url()} (${req.failure()?.errorText ?? 'unknown'})`,
          );
        }
      });

      await page.goto(fixtureOrigin, { waitUntil: 'networkidle' });

      // Both iframes must be blocked from rendering TermForge documents.
      const childFrames = page
        .frames()
        .filter((frame) => frame !== page.mainFrame());
      expect(childFrames.length).toBe(2);

      for (const childFrame of childFrames) {
        const frameUrl = childFrame.url();
        expect(frameUrl.startsWith(targetOrigin)).toBe(false);
        const hasAppShell = await childFrame
          .locator('header, nav, main')
          .count()
          .catch(() => 0);
        expect(hasAppShell).toBe(0);
      }

      // Ordinary top-level navigation to protected routes must remain fully functional.
      for (const route of ['/', '/settings', '/exchange'] as const) {
        const navResponse = await page.goto(route, { waitUntil: 'domcontentloaded' });
        expect(navResponse).not.toBeNull();
        await assertProductionPageHeaders(navResponse!, route);
        await expect(page.locator('body')).toBeVisible();
      }
    } finally {
      await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
    }
  });
});
