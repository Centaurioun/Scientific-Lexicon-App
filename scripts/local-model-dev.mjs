import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOOPBACK_HOST = '127.0.0.1';
export const DEFAULT_LOCAL_MODEL_PORT = '3000';

function assertLoopbackHostValue(flag, value) {
  if (!value || value !== LOOPBACK_HOST) {
    throw new Error(
      `Refused unsafe host binding (${flag}=${value ?? '<missing>'}). ` +
        `scripts/local-model-dev.mjs strictly enforces --hostname ${LOOPBACK_HOST} and never allows public or wildcard bindings.`,
    );
  }
}

function assertValidPort(value) {
  if (!value || !/^\d+$/.test(value)) {
    throw new Error(`Invalid port "${value ?? ''}" for local-model-dev launcher.`);
  }
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error(`Port "${value}" must be an integer between 1 and 65535.`);
  }
  return String(num);
}

/**
 * Normalizes Next.js CLI arguments for loopback-only local model development.
 * Rejects any conflicting or non-127.0.0.1 hostname bindings fail-closed.
 *
 * @param {readonly string[]} rawArgs
 * @param {Readonly<Record<string, string | undefined>>} [baseEnv]
 */
export function normalizeLocalModelDevArgs(rawArgs, baseEnv = process.env) {
  const input = rawArgs[0] === '--' ? rawArgs.slice(1) : [...rawArgs];
  const forwardedArgs = [];
  let bindPort = baseEnv.PORT?.trim()
    ? assertValidPort(baseEnv.PORT.trim())
    : DEFAULT_LOCAL_MODEL_PORT;
  let modelDir = baseEnv.TERMFORGE_LOCAL_MODEL_DIR?.trim() || null;
  let sawExplicitPortFlag = false;

  for (let i = 0; i < input.length; i += 1) {
    const arg = input[i];

    if (arg === '--host' || arg === '--hostname' || arg === '-H') {
      const nextArg = input[i + 1];
      assertLoopbackHostValue(arg, nextArg && !nextArg.startsWith('-') ? nextArg : undefined);
      i += 1;
      continue;
    }

    if (arg.startsWith('--host=')) {
      assertLoopbackHostValue('--host', arg.slice('--host='.length));
      continue;
    }

    if (arg.startsWith('--hostname=')) {
      assertLoopbackHostValue('--hostname', arg.slice('--hostname='.length));
      continue;
    }

    if (arg === '--port' || arg === '-p') {
      const nextArg = input[i + 1];
      bindPort = assertValidPort(nextArg);
      sawExplicitPortFlag = true;
      forwardedArgs.push('--port', bindPort);
      i += 1;
      continue;
    }

    if (arg.startsWith('--port=')) {
      bindPort = assertValidPort(arg.slice('--port='.length));
      sawExplicitPortFlag = true;
      forwardedArgs.push(`--port=${bindPort}`);
      continue;
    }

    if (arg === '--model-dir') {
      const nextArg = input[i + 1];
      if (!nextArg || nextArg.startsWith('-')) {
        throw new Error('Expected directory path after --model-dir.');
      }
      modelDir = nextArg.trim();
      i += 1;
      continue;
    }

    if (arg.startsWith('--model-dir=')) {
      const value = arg.slice('--model-dir='.length).trim();
      if (!value) {
        throw new Error('Expected directory path after --model-dir=.');
      }
      modelDir = value;
      continue;
    }

    forwardedArgs.push(arg);
  }

  if (modelDir !== null && !path.isAbsolute(modelDir)) {
    throw new Error(
      `Configured local model directory must be an absolute path (received "${modelDir}").`,
    );
  }

  const nextArgs = ['--hostname', LOOPBACK_HOST, ...forwardedArgs];
  if (!forwardedArgs.some((arg) => arg === '--webpack' || arg === '--turbopack')) {
    nextArgs.splice(2, 0, '--webpack');
  }
  if (!sawExplicitPortFlag) {
    nextArgs.push('--port', bindPort);
  }

  return {
    nextArgs,
    bindHost: LOOPBACK_HOST,
    bindPort,
    modelDir,
  };
}

/**
 * @param {Readonly<Record<string, string | undefined>>} baseEnv
 * @param {{ bindHost: string; bindPort: string; modelDir: string | null }} config
 * @returns {Record<string, string | undefined>}
 */
export function buildLocalModelLaunchEnv(baseEnv, config) {
  /** @type {Record<string, string | undefined>} */
  const nextEnv = {
    ...baseEnv,
    TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE: 'true',
    TERMFORGE_LOCAL_MODEL_BIND_HOST: config.bindHost,
    TERMFORGE_LOCAL_MODEL_BIND_PORT: config.bindPort,
    TERMFORGE_LOCAL_SIWC_ENABLED: 'true',
    TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'false',
    TERMFORGE_ALLOWED_DEV_ORIGINS: '',
  };
  if (config.modelDir) {
    nextEnv.TERMFORGE_LOCAL_MODEL_DIR = config.modelDir;
  }
  return nextEnv;
}

/**
 * @param {{
 *   argv?: readonly string[];
 *   env?: Readonly<Record<string, string | undefined>>;
 *   resolveNextBin?: () => string;
 *   spawnFn?: typeof spawn;
 * }} [options]
 */
export function runLocalModelDev(options) {
  const baseEnv = options?.env ?? process.env;
  const config = normalizeLocalModelDevArgs(
    options?.argv ?? process.argv.slice(2),
    baseEnv,
  );
  const childEnv = buildLocalModelLaunchEnv(baseEnv, config);
  const resolveNext =
    options?.resolveNextBin ??
    (() => {
      const require = createRequire(import.meta.url);
      return require.resolve('next/dist/bin/next');
    });
  const nextBin = resolveNext();
  const spawnFn = options?.spawnFn ?? spawn;

  return spawnFn(process.execPath, [nextBin, 'dev', ...config.nextArgs], {
    stdio: 'inherit',
    env: childEnv,
  });
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  try {
    const child = runLocalModelDev();
    const forwardSignal = (signal) => {
      if (!child.killed) {
        child.kill(signal);
      }
    };
    process.on('SIGINT', () => forwardSignal('SIGINT'));
    process.on('SIGTERM', () => forwardSignal('SIGTERM'));
    child.on('exit', (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
        return;
      }
      process.exit(code ?? 0);
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
