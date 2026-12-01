// Covers where the connection string is read from and the timeouts passed to connect.
// Does not cover a real database, systemd credentials, or the URL rewrite property.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { censusLine, DEFAULT_CREDENTIAL, jsonl, runWith } from './helpers/pushDoubles.js';

const NO_CREDENTIAL = 'census-push: fail no-credential';
const posixOnly = it.skipIf(process.platform === 'win32');
const files = { census: jsonl([censusLine()]) };

// The argument parser wants POSIX absolute paths. The credential check runs before any file is read,
// so a fixed argv keeps the failure cases the same on every platform.
const argv = ['--data', '/nonexistent', '--owner-uid', '0'];

async function expectNoCredential(result: Awaited<ReturnType<typeof runWith>>): Promise<void> {
  expect(result.code).toBe(1);
  expect(result.out).toEqual([NO_CREDENTIAL]);
  expect(result.configs).toEqual([]);
  expect(result.db.queries).toEqual([]);
}

describe('credential source', () => {
  it('fails when CREDENTIALS_DIRECTORY is unset', async () => {
    await expectNoCredential(await runWith(files, { argv, env: {} }));
  });

  it('fails when CREDENTIALS_DIRECTORY is relative', async () => {
    await expectNoCredential(await runWith(files, { argv, env: { CREDENTIALS_DIRECTORY: 'cred' } }));
    await expectNoCredential(await runWith(files, { argv, env: { CREDENTIALS_DIRECTORY: './cred' } }));
  });

  it('fails when db-url is missing', async () => {
    await expectNoCredential(await runWith(files, { argv, credential: null }));
  });

  it('fails when db-url is empty or only whitespace', async () => {
    await expectNoCredential(await runWith(files, { argv, credential: '' }));
    await expectNoCredential(await runWith(files, { argv, credential: '  \n\t' }));
  });

  it('fails when only DATABASE_URL is set', async () => {
    const result = await runWith(files, { argv, env: { DATABASE_URL: DEFAULT_CREDENTIAL } });
    await expectNoCredential(result);
  });

  it('fails when the credential directory has no db-url but DATABASE_URL is set', async () => {
    const result = await runWith(files, {
      argv,
      credential: null,
      env: (ctx) => ({ CREDENTIALS_DIRECTORY: ctx.credDir, DATABASE_URL: DEFAULT_CREDENTIAL }),
    });
    await expectNoCredential(result);
  });

  posixOnly('reads db-url from CREDENTIALS_DIRECTORY and ignores DATABASE_URL', async () => {
    const result = await runWith(files, {
      credential: 'postgres://writer:from-file@file-host.example.test:5432/aavi',
      env: (ctx) => ({
        CREDENTIALS_DIRECTORY: ctx.credDir,
        DATABASE_URL: 'postgres://other:from-env@env-host.example.test:5432/other',
      }),
    });
    expect(result.configs).toHaveLength(1);
    const url = new URL((result.configs[0] as { connectionString: string }).connectionString);
    expect(url.hostname).toBe('file-host.example.test');
    expect(url.password).toBe('from-file');
  });

  posixOnly('reads no file other than db-url in the directory', async () => {
    const result = await runWith(files, {
      argv,
      credential: null,
      setup: async (ctx) => {
        await mkdir(ctx.credDir, { recursive: true });
        await writeFile(join(ctx.credDir, 'db.url'), DEFAULT_CREDENTIAL);
        await writeFile(join(ctx.credDir, 'DB-URL'), DEFAULT_CREDENTIAL);
      },
    });
    await expectNoCredential(result);
  });
});

describe('connection settings', () => {
  posixOnly('passes the connect and statement timeouts to connect', async () => {
    const result = await runWith(files);
    expect(result.configs).toHaveLength(1);
    expect(result.configs[0]).toMatchObject({ connectionTimeoutMillis: 10000, statement_timeout: 5000 });
  });

  posixOnly('asks for full verification in the connection string', async () => {
    const result = await runWith(files);
    const url = new URL((result.configs[0] as { connectionString: string }).connectionString);
    expect(url.searchParams.getAll('sslmode')).toEqual(['verify-full']);
  });
});
