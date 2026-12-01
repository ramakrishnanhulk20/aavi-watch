// Longest line the caller accepts. Longer lines stay in the result so the caller can count them as refused.
export const MAX_LINE = 65_536;

const NEWLINE = 0x0a;

// Splits on bytes, not text, so a line's length is its byte length and invalid UTF-8 cannot shift a boundary.
// Bytes after the last newline may be a line still being written, so they are left for the next run.
export function splitLines(bytes: Buffer): { lines: Buffer[]; pending: number } {
  const lines: Buffer[] = [];
  let start = 0;
  for (;;) {
    const end = bytes.indexOf(NEWLINE, start);
    if (end === -1) break;
    if (end > start) lines.push(bytes.subarray(start, end));
    start = end + 1;
  }
  return { lines, pending: start < bytes.length ? 1 : 0 };
}
