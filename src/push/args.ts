import { posix } from 'node:path';

export type Args = { data: string; ownerUid: number };

const MAX_UID = 4_294_967_295;

export function parseArgs(argv: readonly string[]): Args | null {
  if (argv.length !== 4) return null;

  let data: string | undefined;
  let uidText: string | undefined;
  for (let i = 0; i < 4; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--data' && data === undefined) data = value;
    else if (flag === '--owner-uid' && uidText === undefined) uidText = value;
    else return null;
  }
  if (data === undefined || uidText === undefined) return null;

  // posix on purpose: the service runs on Linux, and a test on another host must get the same answer.
  // A NUL byte would make the later open() throw instead of refusing cleanly.
  if (!posix.isAbsolute(data) || data.includes('\0')) return null;

  if (!/^[0-9]+$/.test(uidText)) return null;
  const ownerUid = Number(uidText);
  if (!Number.isSafeInteger(ownerUid) || ownerUid > MAX_UID) return null;

  return { data, ownerUid };
}
