import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export type FileRefusal =
  | 'missing'
  | 'symlink'
  | 'not-regular'
  | 'wrong-owner'
  | 'unreadable';

export type ReadResult = { ok: true; bytes: Buffer; skippedBytes: number } | { ok: false; reason: FileRefusal };

export const MAX_FILE_BYTES = 8_388_608;

// The flags are absent on some platforms, so a missing one counts as 0 instead of breaking the OR.
const FLAGS =
  constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

export async function readInput(path: string, ownerUid: number): Promise<ReadResult> {
  let handle;
  try {
    handle = await open(path, FLAGS);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === 'ELOOP') return { ok: false, reason: 'symlink' };
    if (code === 'ENOENT') return { ok: false, reason: 'missing' };
    return { ok: false, reason: 'unreadable' };
  }

  try {
    // Checks use the open handle, so the file cannot be swapped between check and read.
    const info = await handle.stat();
    if (!info.isFile()) return { ok: false, reason: 'not-regular' };
    if (info.uid !== ownerUid) return { ok: false, reason: 'wrong-owner' };
    // A larger file is read from its tail, by position on this same handle, so the no-follow check still covers the bytes read.
    const skippedBytes = Math.max(0, info.size - MAX_FILE_BYTES);
    const buffer = Buffer.allocUnsafe(MAX_FILE_BYTES);
    let length = 0;
    while (length < MAX_FILE_BYTES) {
      const { bytesRead } = await handle.read(buffer, length, MAX_FILE_BYTES - length, skippedBytes + length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return { ok: true, bytes: buffer.subarray(0, length), skippedBytes };
  } catch {
    return { ok: false, reason: 'unreadable' };
  } finally {
    await handle.close().catch(() => {});
  }
}
