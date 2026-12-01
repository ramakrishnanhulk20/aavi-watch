import { open } from 'node:fs/promises';
import { posix } from 'node:path';

export interface ClientConfig {
  connectionString: string;
  connectionTimeoutMillis: number;
  statement_timeout: number;
}

const MAX_CREDENTIAL_BYTES = 4_096;
const CONNECT_TIMEOUT_MS = 10_000;
const STATEMENT_TIMEOUT_MS = 5_000;

export async function readConnectionString(
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | null> {
  const dir = env.CREDENTIALS_DIRECTORY;
  if (typeof dir !== 'string' || !posix.isAbsolute(dir)) return null;
  let handle;
  try {
    handle = await open(posix.join(dir, 'db-url'), 'r');
    const buf = Buffer.alloc(MAX_CREDENTIAL_BYTES + 1);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    if (bytesRead > MAX_CREDENTIAL_BYTES) return null;
    const text = buf.subarray(0, bytesRead).toString('utf8').trimEnd();
    return text === '' ? null : text;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

// pg-connection-string 2.14.1, without uselibpqcompat, maps sslmode=verify-full to
// `ssl = true`. pg then uses Node's default TLS options: the certificate chain and the
// host name are both checked, and nothing sets rejectUnauthorized to false or replaces
// checkServerIdentity. An `ssl` option on the config would override the string, so none
// is passed. Removing every sslmode first stops a duplicate parameter from winning.
export function clientConfig(connectionString: string): ClientConfig | null {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return null;
  }
  url.searchParams.delete('sslmode');
  url.searchParams.set('sslmode', 'verify-full');
  return {
    connectionString: url.toString(),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
  };
}
