import { mkdtemp, readFile, rm, symlink, lstat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createEmptySiwcMetadata,
  readSiwcMetadataAt,
  validateSiwcRegistrationMetadata,
  writeSiwcMetadataAt,
} from '@/server/siwc/siwc-metadata';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function createMetadataPath(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'termforge-siwc-test-'));
  temporaryRoots.push(root);
  return path.join(root, 'private', 'siwc-registrations.json');
}

describe('private SIWC registration metadata', () => {
  it('validates only bounded, uniquely associated registration records', () => {
    const now = new Date().toISOString();
    const metadata = {
      ...createEmptySiwcMetadata(),
      accounts: [{
        accountRef: '550e8400-e29b-41d4-a716-446655440000',
        subject: 'opaque-subject',
        clientId: 'oaiapp_registered_1',
        firstRegisteredAt: now,
        lastValidatedAt: now,
      }],
    };
    expect(validateSiwcRegistrationMetadata(metadata)).not.toBeNull();
    expect(validateSiwcRegistrationMetadata({ ...metadata, accounts: [metadata.accounts[0], metadata.accounts[0]] })).toBeNull();
    expect(validateSiwcRegistrationMetadata({ ...metadata, hostId: 'urn:uuid:bad' })).toBeNull();
  });

  it('writes atomically with owner-only permissions and reads the exact validated record', async () => {
    const filePath = await createMetadataPath();
    const now = new Date().toISOString();
    const metadata = {
      ...createEmptySiwcMetadata(),
      accounts: [{
        accountRef: '550e8400-e29b-41d4-a716-446655440000',
        subject: 'opaque-subject',
        clientId: 'oaiapp_registered_1',
        firstRegisteredAt: now,
        lastValidatedAt: now,
      }],
    };
    await writeSiwcMetadataAt(filePath, metadata);
    expect(await readSiwcMetadataAt(filePath)).toEqual(metadata);
    expect(await readFile(filePath, 'utf8')).toContain('oaiapp_registered_1');
    const mode = (await lstat(filePath)).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it('refuses to follow a symlink at the metadata target', async () => {
    const filePath = await createMetadataPath();
    const targetPath = path.join(path.dirname(filePath), 'target.json');
    await writeMetadataTarget(targetPath);
    await symlink(targetPath, filePath);
    await expect(readSiwcMetadataAt(filePath)).rejects.toThrow(/regular file, not a link/i);
  });

  it('rejects metadata above the byte limit before reading its contents', async () => {
    const filePath = await createMetadataPath();
    await writeMetadataTarget(filePath);
    await writeFile(filePath, Buffer.alloc(64 * 1024 + 1, 0x20));
    await expect(readSiwcMetadataAt(filePath)).rejects.toThrow(/size limit/i);
  });

  it('accepts a valid metadata document exactly at the byte limit', async () => {
    const filePath = await createMetadataPath();
    await writeMetadataTarget(filePath);
    const now = new Date().toISOString();
    const metadata = {
      ...createEmptySiwcMetadata(),
      accounts: [{
        accountRef: '550e8400-e29b-41d4-a716-446655440000',
        subject: 'opaque-subject',
        clientId: 'oaiapp_registered_1',
        firstRegisteredAt: now,
        lastValidatedAt: now,
      }],
    };
    const document = JSON.stringify(metadata);
    await writeFile(filePath, `${document}${' '.repeat(64 * 1024 - Buffer.byteLength(document))}`);
    expect(await readSiwcMetadataAt(filePath)).toEqual(metadata);
  });
});

async function writeMetadataTarget(targetPath: string): Promise<void> {
  const now = new Date().toISOString();
  await writeSiwcMetadataAt(targetPath, { ...createEmptySiwcMetadata(), accounts: [{
    accountRef: '550e8400-e29b-41d4-a716-446655440000',
    subject: 'opaque-subject',
    clientId: 'oaiapp_registered_1',
    firstRegisteredAt: now,
    lastValidatedAt: now,
  }] });
}
