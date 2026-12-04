// Longest line the caller accepts. Longer lines stay in the result so the caller can count them as refused.
export const MAX_LINE = 65_536;

const NEWLINE = 0x0a;

// Splits on bytes, not text, so a line's length is its byte length and invalid UTF-8 cannot shift a boundary.
// Bytes after the last newline may be a line still being written, so they are left for the next run.
export function splitLines(bytes: Buffer, startOffset = 0): { lines: Buffer[]; pending: number } {
  const lines: Buffer[] = [];
  let start = 0;
  if (startOffset > 0) {
    // The read began inside the file, so the first fragment may be the end of a line. It is dropped, even when it happens to be whole.
    const first = bytes.indexOf(NEWLINE);
    if (first === -1) return { lines, pending: bytes.length > 0 ? 1 : 0 };
    start = first + 1;
  }
  for (;;) {
    const end = bytes.indexOf(NEWLINE, start);
    if (end === -1) break;
    if (end > start) lines.push(bytes.subarray(start, end));
    start = end + 1;
  }
  return { lines, pending: start < bytes.length ? 1 : 0 };
}

// The part of a parsed line that the later-ok label needs. A line with status 'ok' is a success.
export interface CensusLine {
  source: string;
  day: string;
  status: string | null;
}

// "<source> <day>" pairs where a failure line comes before a success line in file order.
// It reads the file's own lines only. The stored row is never an input, because a planted row
// must not be able to make a difference look harmless.
export function laterOkDays(lines: ReadonlyArray<CensusLine>): Set<string> {
  const failed = new Set<string>();
  const result = new Set<string>();
  for (const line of lines) {
    const pair = `${line.source} ${line.day}`;
    if (line.status === 'ok') {
      if (failed.has(pair)) result.add(pair);
    } else {
      failed.add(pair);
    }
  }
  return result;
}
