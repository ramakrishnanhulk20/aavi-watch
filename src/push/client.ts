import pg from 'pg';
import type { ClientConfig } from './credential.js';

// The DATE parser (OID 1082) is set before the client exists, so no query can run
// without it. Without it pg builds a local Date, which can move a stored day by one.
// The error listener has an empty body on purpose: pg error text can carry the host
// or the connection string, and nothing here may print it.
export function createClient(config: ClientConfig): pg.Client {
  pg.types.setTypeParser(1082, (text: string) => text);
  const client = new pg.Client(config);
  client.on('error', () => {});
  return client;
}
