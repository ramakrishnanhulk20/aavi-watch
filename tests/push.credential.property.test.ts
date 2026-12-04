// Property 9: The URL always asks for full verification
// Validates: Requirements 5.1, 5.2, 5.3
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clientConfig } from '../src/push/credential.js';
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

const word = fc.stringMatching(/^[a-z0-9]{1,8}$/);
const otherParam = fc.tuple(word, word).map(([k, v]) => `x${k}=${v}`);
const sslParam = fc.oneof(
  fc.string({ maxLength: 12 }).map((v) => `sslmode=${encodeURIComponent(v)}`),
  fc.constantFrom('disable', 'require', 'verify-ca', 'verify-full', 'prefer', '').map((v) => `sslmode=${v}`),
);

const urls = fc
  .tuple(word, word, word, fc.array(fc.oneof(otherParam, sslParam), { maxLength: 6 }))
  .map(([user, host, db, params]) => {
    const query = params.length > 0 ? `?${params.join('&')}` : '';
    return `postgresql://${user}:pw@${host}.example.com:5432/${db}${query}`;
  });

describe('clientConfig sslmode rewrite', () => {
  it('leaves exactly one sslmode value, verify-full, with fixed timeouts', () => {
    fc.assert(
      fc.property(urls, (input) => {
        const config = clientConfig(input);
        expect(config).not.toBeNull();
        const out = new URL(config!.connectionString);
        expect(out.searchParams.getAll('sslmode')).toEqual(['verify-full']);
        expect(config!.connectionTimeoutMillis).toBe(10_000);
        expect(config!.statement_timeout).toBe(5_000);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);
});
