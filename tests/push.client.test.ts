// Covers the DATE parser, its call order before the first query, and the silent error listener.
// Does not cover a real connection or any query.
import { describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
const parsers = new Map<number, (text: string) => unknown>();
const listeners: Array<{ event: string; fn: (...args: unknown[]) => void }> = [];

vi.mock('pg', () => {
  class Client {
    constructor() {
      calls.push('construct');
    }
    on(event: string, fn: (...args: unknown[]) => void) {
      calls.push(`on:${event}`);
      listeners.push({ event, fn });
      return this;
    }
  }
  const types = {
    setTypeParser(oid: number, fn: (text: string) => unknown) {
      calls.push(`setTypeParser:${oid}`);
      parsers.set(oid, fn);
    },
    getTypeParser(oid: number) {
      return parsers.get(oid) ?? ((text: string) => new Date(text));
    },
  };
  return { default: { Client, types } };
});

import pg from 'pg';
import { createClient } from '../src/push/client.js';

describe('createClient', () => {
  it('sets the DATE parser to return the raw string, before the client is built', () => {
    createClient({} as Parameters<typeof createClient>[0]);

    expect(pg.types.getTypeParser(1082)('2025-07-01')).toBe('2025-07-01');
    expect(calls.indexOf('setTypeParser:1082')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('setTypeParser:1082')).toBeLessThan(calls.indexOf('construct'));
  });

  it('adds an error listener that prints nothing', () => {
    const out = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const err = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      listeners.length = 0;
      createClient({} as Parameters<typeof createClient>[0]);
      const handlers = listeners.filter((l) => l.event === 'error');
      expect(handlers).toHaveLength(1);
      handlers[0]!.fn(new Error('connect postgres://user:secret@host/db failed'));
      expect(out).not.toHaveBeenCalled();
      expect(err).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      out.mockRestore();
      err.mockRestore();
      log.mockRestore();
      error.mockRestore();
    }
  });
});
