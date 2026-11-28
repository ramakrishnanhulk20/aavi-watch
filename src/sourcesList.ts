import type { SourceSpec } from '@aavi/sources';
import type { Files } from './run.js';

export interface SourceEntry {
  key: string;
  name: string;
  publisherPage: string;
}

export function buildSourcesList(registry: ReadonlyMap<string, SourceSpec>): SourceEntry[] {
  const entries: SourceEntry[] = [];
  for (const [key, spec] of registry) {
    entries.push({ key, name: spec.name, publisherPage: spec.publisherPage });
  }
  return entries;
}

// The line is fixed so a failure never carries a path, a message or a URL.
export const SOURCES_WRITE_FAILED_LINE = 'error: sources-write-failed';

// Truncate first so a shorter list never leaves bytes of an older, longer file
// behind. Rewriting the same entries yields the same bytes.
export async function writeSourcesList(
  files: Files,
  path: string,
  entries: SourceEntry[],
  out: (line: string) => void,
): Promise<boolean> {
  try {
    const text = JSON.stringify({ sources: entries }) + '\n';
    const size = await files.size(path);
    if (size !== null) await files.truncate(path, 0);
    const written = await files.append(path, text);
    if (written !== Buffer.byteLength(text, 'utf8')) throw new Error('short write');
    return true;
  } catch {
    out(SOURCES_WRITE_FAILED_LINE);
    return false;
  }
}
