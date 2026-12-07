import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export interface SiwcAccountRegistration {
  readonly accountRef: string;
  readonly subject: string;
  readonly clientId: string;
  readonly firstRegisteredAt: string;
  readonly lastValidatedAt: string;
}

export interface SiwcRegistrationMetadata {
  readonly version: 1;
  readonly hostId: string;
  readonly accounts: readonly SiwcAccountRegistration[];
}

export class SiwcMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiwcMetadataError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

export function validateSiwcRegistrationMetadata(value: unknown): SiwcRegistrationMetadata | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (typeof value.hostId !== 'string' || !/^urn:uuid:[0-9a-f-]{36}$/i.test(value.hostId)) return null;
  if (!Array.isArray(value.accounts) || value.accounts.length > 20) return null;

  const refs = new Set<string>();
  const subjects = new Set<string>();
  const accounts: SiwcAccountRegistration[] = [];
  for (const entry of value.accounts) {
    if (!isRecord(entry)) return null;
    if (!isSafeText(entry.accountRef, 80) || !/^[0-9a-f-]{36}$/i.test(entry.accountRef)) return null;
    if (!isSafeText(entry.subject, 512)) return null;
    if (!isSafeText(entry.clientId, 200) || /[^a-zA-Z0-9._-]/.test(entry.clientId)) return null;
    if (!isSafeText(entry.firstRegisteredAt, 40) || !Number.isFinite(Date.parse(entry.firstRegisteredAt))) return null;
    if (!isSafeText(entry.lastValidatedAt, 40) || !Number.isFinite(Date.parse(entry.lastValidatedAt))) return null;
    if (refs.has(entry.accountRef) || subjects.has(entry.subject)) return null;
    refs.add(entry.accountRef);
    subjects.add(entry.subject);
    accounts.push({
      accountRef: entry.accountRef,
      subject: entry.subject,
      clientId: entry.clientId,
      firstRegisteredAt: entry.firstRegisteredAt,
      lastValidatedAt: entry.lastValidatedAt,
    });
  }
  return { version: 1, hostId: value.hostId, accounts };
}

export function createEmptySiwcMetadata(): SiwcRegistrationMetadata {
  return { version: 1, hostId: `urn:uuid:${randomUUID()}`, accounts: [] };
}

export function resolveSiwcMetadataPath(): string {
  return path.join(homedir(), '.config', 'termforge', 'siwc-registrations.json');
}

async function preparePrivateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new SiwcMetadataError('Private SIWC metadata directory is not a real directory.');
  }
  await chmod(directory, 0o700);
}

export async function readSiwcMetadataAt(filePath: string): Promise<SiwcRegistrationMetadata | null> {
  let stat;
  try {
    stat = await lstat(filePath);
  } catch (error) {
    if (isRecord(error) && error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw new SiwcMetadataError('SIWC registration metadata must be a regular file, not a link.');
  }
  await chmod(filePath, 0o600);
  const handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  let raw: string;
  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile() || openedStat.size > 64 * 1024) {
      throw new SiwcMetadataError('SIWC registration metadata exceeds its size limit or is not a regular file.');
    }
    const maxBytes = 64 * 1024;
    const boundedBytes = Buffer.allocUnsafe(maxBytes + 1);
    let bytesRead = 0;
    while (bytesRead < boundedBytes.length) {
      const result = await handle.read(
        boundedBytes,
        bytesRead,
        boundedBytes.length - bytesRead,
        bytesRead,
      );
      if (result.bytesRead === 0) break;
      bytesRead += result.bytesRead;
    }
    if (bytesRead > maxBytes) {
      throw new SiwcMetadataError('SIWC registration metadata exceeds its size limit.');
    }
    raw = boundedBytes.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new SiwcMetadataError('SIWC registration metadata is invalid JSON.');
  }
  const validated = validateSiwcRegistrationMetadata(parsed);
  if (!validated) throw new SiwcMetadataError('SIWC registration metadata failed schema validation.');
  return validated;
}

export async function writeSiwcMetadataAt(
  filePath: string,
  metadata: SiwcRegistrationMetadata,
): Promise<void> {
  const validated = validateSiwcRegistrationMetadata(metadata);
  if (!validated) throw new SiwcMetadataError('Refusing to write invalid SIWC registration metadata.');
  const directory = path.dirname(filePath);
  await preparePrivateDirectory(directory);

  let existingStat;
  try {
    existingStat = await lstat(filePath);
  } catch (error) {
    if (!(isRecord(error) && error.code === 'ENOENT')) throw error;
  }
  if (existingStat && (!existingStat.isFile() || existingStat.isSymbolicLink())) {
    throw new SiwcMetadataError('SIWC registration metadata target must be a regular file, not a link.');
  }

  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  const handle = await open(temporaryPath, 'wx', 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await chmod(temporaryPath, 0o600);
  try {
    await rename(temporaryPath, filePath);
    await chmod(filePath, 0o600);
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

let initializedMetadata: Promise<SiwcRegistrationMetadata> | null = null;
let metadataMutationQueue: Promise<void> = Promise.resolve();

function serializeMetadataMutation<T>(mutation: () => Promise<T>): Promise<T> {
  const result = metadataMutationQueue.then(mutation, mutation);
  metadataMutationQueue = result.then(() => undefined, () => undefined);
  return result;
}

export function resetSiwcMetadataCacheForTests(): void {
  initializedMetadata = null;
  metadataMutationQueue = Promise.resolve();
}

export async function loadOrInitializeSiwcMetadata(): Promise<SiwcRegistrationMetadata> {
  if (!initializedMetadata) {
    initializedMetadata = (async () => {
      const filePath = resolveSiwcMetadataPath();
      const current = await readSiwcMetadataAt(filePath);
      if (current) return current;
      const created = createEmptySiwcMetadata();
      await writeSiwcMetadataAt(filePath, created);
      return created;
    })().catch((error) => {
      initializedMetadata = null;
      throw error;
    });
  }
  return initializedMetadata;
}

export async function saveSiwcAccountRegistration(
  account: Omit<SiwcAccountRegistration, 'accountRef' | 'firstRegisteredAt'> & {
    readonly accountRef?: string;
    readonly firstRegisteredAt?: string;
  },
): Promise<SiwcAccountRegistration> {
  return serializeMetadataMutation(async () => {
    const filePath = resolveSiwcMetadataPath();
    const metadata = await loadOrInitializeSiwcMetadata();
    const existing = metadata.accounts.find((item) => item.subject === account.subject);
    const validated: SiwcAccountRegistration = {
      accountRef: existing?.accountRef ?? account.accountRef ?? randomUUID(),
      subject: account.subject,
      clientId: account.clientId,
      firstRegisteredAt: existing?.firstRegisteredAt ?? account.firstRegisteredAt ?? new Date().toISOString(),
      lastValidatedAt: account.lastValidatedAt,
    };
    const accounts = existing
      ? metadata.accounts.map((item) => item.subject === account.subject ? validated : item)
      : [...metadata.accounts, validated];
    const next = validateSiwcRegistrationMetadata({ ...metadata, accounts });
    if (!next) throw new SiwcMetadataError('SIWC account registration failed schema validation.');
    await writeSiwcMetadataAt(filePath, next);
    initializedMetadata = Promise.resolve(next);
    return validated;
  });
}

function isSameSiwcRegistration(a: SiwcAccountRegistration, b: SiwcAccountRegistration): boolean {
  return (
    a.accountRef === b.accountRef &&
    a.subject === b.subject &&
    a.clientId === b.clientId &&
    a.firstRegisteredAt === b.firstRegisteredAt &&
    a.lastValidatedAt === b.lastValidatedAt
  );
}

export async function removeSiwcAccountRegistration(
  accountRef: string,
  expectedRegistration?: SiwcAccountRegistration,
): Promise<void> {
  return serializeMetadataMutation(async () => {
    const filePath = resolveSiwcMetadataPath();
    const metadata = await loadOrInitializeSiwcMetadata();
    const existing = metadata.accounts.find((account) => account.accountRef === accountRef);
    if (!existing || (expectedRegistration && !isSameSiwcRegistration(existing, expectedRegistration))) return;
    const accounts = metadata.accounts.filter((account) => account.accountRef !== accountRef);
    const next = validateSiwcRegistrationMetadata({ ...metadata, accounts });
    if (!next) throw new SiwcMetadataError('Could not validate SIWC metadata after account removal.');
    await writeSiwcMetadataAt(filePath, next);
    initializedMetadata = Promise.resolve(next);
  });
}
