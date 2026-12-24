import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

const DEV_FRAME_ANCESTORS =
  "frame-ancestors 'self' https://aistudio.google.com https://*.scf.usercontent.goog https://*.run.app";

function getHeaderValues(
  headersArray: { name: string; value: string }[],
  headerName: string,
): string[] {
  const target = headerName.toLowerCase();
  return headersArray
    .filter((header) => header.name.toLowerCase() === target)
    .map((header) => header.value.trim());
}

test.describe('Development HTTP security headers and preview framing compatibility (SL-STITCH-SEC-01)', () => {
  test('applies baseline headers and narrow preview frame-ancestors without conflicting X-Frame-Options in dev', async ({
    request,
  }) => {
    for (const route of ['/', '/settings', '/exchange'] as const) {
      const response = await request.get(route);
      expect(response.status()).toBe(200);
      const headers = response.headersArray();

      expect(getHeaderValues(headers, 'x-content-type-options')).toEqual(['nosniff']);
      expect(getHeaderValues(headers, 'referrer-policy')).toEqual([
        'strict-origin-when-cross-origin',
      ]);
      expect(getHeaderValues(headers, 'x-frame-options')).toEqual([]);
      expect(getHeaderValues(headers, 'content-security-policy')).toEqual([
        DEV_FRAME_ANCESTORS,
      ]);
    }
  });

  test('preserves strict OAuth callback headers even in development mode', async ({
    request,
  }) => {
    const response = await request.get('/auth/callback');
    expect(response.status()).toBe(403);
    const headers = response.headersArray();

    expect(getHeaderValues(headers, 'referrer-policy')).toEqual(['no-referrer']);
    expect(getHeaderValues(headers, 'x-content-type-options')).toEqual(['nosniff']);
    expect(getHeaderValues(headers, 'x-frame-options')).toEqual(['DENY']);
    expect(getHeaderValues(headers, 'content-security-policy')).toEqual([
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    ]);
  });

  test('blocks unauthorized cross-origin framing in dev mode while allowing same-origin preview framing', async ({
    page,
    baseURL,
  }) => {
    const targetOrigin = baseURL ?? 'http://127.0.0.1:3100';

    const fixtureServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Unauthorized Origin Fixture</title></head>
  <body>
    <iframe id="unauthorized" src="${targetOrigin}/" width="600" height="400"></iframe>
  </body>
</html>`);
    });

    await new Promise<void>((resolve) => {
      fixtureServer.listen(0, '127.0.0.1', () => resolve());
    });

    const address = fixtureServer.address() as AddressInfo;
    const fixtureOrigin = `http://127.0.0.1:${address.port}`;

    try {
      await page.goto(fixtureOrigin, { waitUntil: 'networkidle' });
      const unauthorizedFrame = page
        .frames()
        .find((frame) => frame !== page.mainFrame());
      expect(unauthorizedFrame).toBeDefined();
      expect(unauthorizedFrame!.url().startsWith(targetOrigin)).toBe(false);

      // Verify 'self' framing works in dev mode (demonstrates the narrow dev exception).
      await page.goto('/settings', { waitUntil: 'domcontentloaded' });
      await page.evaluate((origin) => {
        const iframe = document.createElement('iframe');
        iframe.id = 'same-origin-preview';
        iframe.src = `${origin}/`;
        document.body.appendChild(iframe);
      }, targetOrigin);

      await expect
        .poll(() =>
          page
            .frames()
            .some(
              (frame) =>
                frame !== page.mainFrame() &&
                frame.url().startsWith(`${targetOrigin}/`),
            ),
        )
        .toBe(true);
    } finally {
      await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
    }
  });
});
