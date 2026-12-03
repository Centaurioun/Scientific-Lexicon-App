export const LOCAL_MODEL_CUSTOM_HEADER = 'x-termforge-local-model-request' as const;
export const LOCAL_MODEL_CUSTOM_HEADER_VALUE = '1' as const;

export const LOCAL_MODEL_NO_STORE_HEADERS: Record<string, string> = {
  'cache-control': 'no-store, private',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
};

export interface HeaderLookup {
  get(name: string): string | null;
}

export interface LoopbackGuardInput {
  readonly method: string;
  readonly headers: HeaderLookup;
  readonly requireOrigin?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export type LoopbackGuardResult =
  | {
      readonly ok: true;
      readonly bindHost: '127.0.0.1';
      readonly bindPort: string;
      readonly expectedOrigin: string;
    }
  | {
      readonly ok: false;
      readonly status: 400 | 403;
      readonly errorCode:
        | 'LOCAL_MODEL_HOST_DISABLED'
        | 'PROXY_HEADER_REJECTED'
        | 'HOST_MISMATCH'
        | 'MISSING_CUSTOM_HEADER'
        | 'CROSS_ORIGIN_REJECTED'
        | 'ORIGIN_MISMATCH';
      readonly errorMessage: string;
    };

export function isTrustedLoopbackHostEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE !== 'true') {
    return false;
  }
  const bindHost = env.TERMFORGE_LOCAL_MODEL_BIND_HOST?.trim() || '127.0.0.1';
  return bindHost === '127.0.0.1';
}

export function resolveConfiguredLoopbackPort(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const raw =
    env.TERMFORGE_LOCAL_MODEL_BIND_PORT?.trim() || env.PORT?.trim() || '3000';
  return /^\d+$/.test(raw) ? raw : '3000';
}

/**
 * Enforces explicit loopback-only same-origin request invariants BEFORE any
 * local filesystem inspection or asset read occurs.
 */
export function verifyTrustedLoopbackRequest(
  input: LoopbackGuardInput,
): LoopbackGuardResult {
  const env = input.env ?? process.env;

  if (!isTrustedLoopbackHostEnabled(env)) {
    return {
      ok: false,
      status: 403,
      errorCode: 'LOCAL_MODEL_HOST_DISABLED',
      errorMessage:
        'Local filesystem model access is disabled in hosted mode. Launch TermForge explicitly on 127.0.0.1 via node scripts/local-model-dev.mjs.',
    };
  }

  const bindPort = resolveConfiguredLoopbackPort(env);
  const expectedHost = bindPort === '80' ? '127.0.0.1' : `127.0.0.1:${bindPort}`;
  const expectedOrigin =
    bindPort === '80' ? 'http://127.0.0.1' : `http://127.0.0.1:${bindPort}`;

  const host = input.headers.get('host')?.trim() ?? '';
  if (host !== expectedHost) {
    return {
      ok: false,
      status: 403,
      errorCode: 'HOST_MISMATCH',
      errorMessage:
        'Request Host header does not match the configured 127.0.0.1 loopback binding.',
    };
  }

  // Next.js adds these headers for direct requests too; admit only exact loopback metadata.
  const forwardedHost = input.headers.get('x-forwarded-host')?.trim() ?? null;
  const forwardedProto = input.headers.get('x-forwarded-proto')?.trim() ?? null;
  const forwardedFor = input.headers.get('x-forwarded-for')?.trim() ?? null;
  if (
    input.headers.get('forwarded') !== null ||
    (forwardedHost !== null && forwardedHost !== expectedHost) ||
    (forwardedProto !== null && forwardedProto !== 'http') ||
    (forwardedFor !== null &&
      !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(forwardedFor))
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: 'PROXY_HEADER_REJECTED',
      errorMessage: 'Forwarded proxy headers must match the direct 127.0.0.1 loopback request.',
    };
  }

  const customHeader = input.headers.get(LOCAL_MODEL_CUSTOM_HEADER)?.trim();
  if (customHeader !== LOCAL_MODEL_CUSTOM_HEADER_VALUE) {
    return {
      ok: false,
      status: 403,
      errorCode: 'MISSING_CUSTOM_HEADER',
      errorMessage: 'Missing required local-model same-origin request header.',
    };
  }

  const secFetchSite = input.headers.get('sec-fetch-site')?.trim();
  if (secFetchSite !== 'same-origin') {
    return {
      ok: false,
      status: 403,
      errorCode: 'CROSS_ORIGIN_REJECTED',
      errorMessage: 'Rejected request without Sec-Fetch-Site: same-origin context.',
    };
  }

  const method = input.method.toUpperCase();
  const origin = input.headers.get('origin')?.trim() ?? null;
  const requireOrigin =
    input.requireOrigin ?? (method !== 'GET' && method !== 'HEAD');

  if (requireOrigin && !origin) {
    return {
      ok: false,
      status: 403,
      errorCode: 'ORIGIN_MISMATCH',
      errorMessage: 'Origin header is required for local-model state mutations.',
    };
  }

  if (origin !== null && origin !== expectedOrigin) {
    return {
      ok: false,
      status: 403,
      errorCode: 'ORIGIN_MISMATCH',
      errorMessage: 'Request Origin does not match the trusted loopback origin.',
    };
  }

  return {
    ok: true,
    bindHost: '127.0.0.1',
    bindPort,
    expectedOrigin,
  };
}
