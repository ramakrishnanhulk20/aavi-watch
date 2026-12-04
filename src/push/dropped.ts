import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export interface Dropped {
  census: number;
  fields: number;
}

export const DROPPED_FILE = 'dropped.json';

export type DroppedRead = { counts: Dropped; unreadable: boolean };

// The file holds two numbers. Anything near this size is not that file.
export const MAX_DROPPED_BYTES = 1024;

const NONE: Dropped = { census: 0, fields: 0 };
const FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function parseCounts(text: string): Dropped | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== 2 || keys[0] !== 'census' || keys[1] !== 'fields') return null;
  const { census, fields } = value as Record<string, unknown>;
  return isCount(census) && isCount(fields) ? { census, fields } : null;
}

// Reads the count the Staging_Script left beside the staged files, with the checks the staged files get.
// An absent file means nothing was dropped. A file that fails a check counts as 0 and is flagged, so the
// push can say so without stopping.
export async function readDropped(path: string, ownerUid: number): Promise<DroppedRead> {
  let handle;
  try {
    handle = await open(path, FLAGS);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    return { counts: NONE, unreadable: code !== 'ENOENT' };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.uid !== ownerUid || info.size > MAX_DROPPED_BYTES) {
      return { counts: NONE, unreadable: true };
    }
    const buffer = Buffer.alloc(info.size);
    let length = 0;
    while (length < info.size) {
      const { bytesRead } = await handle.read(buffer, length, info.size - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    const counts = parseCounts(buffer.subarray(0, length).toString('utf8'));
    return counts === null ? { counts: NONE, unreadable: true } : { counts, unreadable: false };
  } catch {
    return { counts: NONE, unreadable: true };
  } finally {
    await handle.close().catch(() => {});
  }
}
