export const MAX_ROWS = 2_000;

// Newest days win because the program keeps no state: taking the oldest rows would send the same
// rows on every run and never reach newer days. Plain string order is correct for YYYY-MM-DD.
export function capRows<R>(
  rows: readonly R[],
  keyOf: (row: R) => { source: string; day: string },
): { kept: R[]; capped: number } {
  const sorted = rows
    .map((row) => ({ row, key: keyOf(row) }))
    .sort((a, b) => {
      if (a.key.day !== b.key.day) return a.key.day < b.key.day ? 1 : -1;
      if (a.key.source !== b.key.source) return a.key.source < b.key.source ? -1 : 1;
      return 0;
    });
  return {
    kept: sorted.slice(0, MAX_ROWS).map((entry) => entry.row),
    capped: Math.max(0, rows.length - MAX_ROWS),
  };
}
