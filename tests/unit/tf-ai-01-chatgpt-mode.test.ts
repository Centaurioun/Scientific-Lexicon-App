import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NextRequest } from 'next/server';
import { POST } from '@/app/api/ai-review/chatgpt/route';
import { POST as writingQaPost } from '@/app/api/writing-qa/advisory/route';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('ChatGPT provider mode selection', () => {
  it('requires an explicit plan or API-key mode', async () => {
    const response = await POST(new Request('http://127.0.0.1/api/ai-review/chatgpt', {
      method: 'POST', body: '{}', headers: { 'content-type': 'application/json' },
    }) as NextRequest);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ errorCode: 'CHATGPT_CONNECTION_MODE_REQUIRED' });
  });

  it('keeps Writing QA plan mode isolated when only an API key is available', async () => {
    vi.stubEnv('TERMFORGE_EXTERNAL_AI_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_AI_ACCESS_TOKEN', 'synthetic-caller-secret');
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-api-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await writingQaPost(new Request('http://127.0.0.1/api/writing-qa/advisory', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-termforge-ai-token': 'synthetic-caller-secret',
        'x-termforge-chatgpt-mode': 'chatgpt-plan',
      },
      body: JSON.stringify({ payload: { provider: 'chatgpt-siwc' } }),
    }));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'SIWC_LOCAL_SESSION_REQUIRED',
      errorMessage: expect.stringContaining('no API billing fallback was attempted'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not silently route a selected plan request to an available API key when the local session is absent', async () => {
    vi.stubEnv('TERMFORGE_EXTERNAL_AI_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_AI_ACCESS_TOKEN', 'synthetic-caller-secret');
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-api-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await POST(new Request('http://127.0.0.1/api/ai-review/chatgpt', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-termforge-ai-token': 'synthetic-caller-secret',
        'x-termforge-chatgpt-mode': 'chatgpt-plan',
      },
      body: '{}',
    }) as NextRequest);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      errorCode: 'SIWC_LOCAL_SESSION_REQUIRED',
      errorMessage: expect.stringContaining('no API billing fallback was attempted'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
