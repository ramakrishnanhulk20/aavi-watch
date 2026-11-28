import { Badge } from '@kirocrew/app-sdk/ui';

export interface TrendPoint {
  date: string;
  total: number;
  counts: Record<string, number>;
}

export interface SourceRow {
  key: string;
  name: string;
  publisherPage: string;
  state: 'ok' | 'failed' | 'none';
  takenAt: string | null;
  total: number | null;
  counts: Record<string, number>;
  unknownShare: number | null;
  failure: string | null;
  trend: TrendPoint[];
}

// The page text is rendered by a browser, so only web links become anchors.
function webHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}

function percent(share: number | null): string {
  return share === null ? 'n/a' : `${(share * 100).toFixed(1)}%`;
}

function unknownShareOf(point: TrendPoint): number {
  return point.total > 0 ? (point.counts.unknown ?? 0) / point.total : 0;
}

function Trend({ points }: { points: TrendPoint[] }) {
  if (points.length < 2) {
    return <span className="text-muted">{points.length === 1 ? '1 day' : 'no data'}</span>;
  }
  const shares = points.map(unknownShareOf);
  const max = Math.max(...shares, 0.0001);
  const width = 90;
  const height = 24;
  const step = width / (points.length - 1);
  const line = shares
    .map((s, i) => `${(i * step).toFixed(1)},${(height - (s / max) * (height - 2) - 1).toFixed(1)}`)
    .join(' ');
  const first = shares[0] ?? 0;
  const last = shares[shares.length - 1] ?? 0;
  const label = `Unknown share over ${points.length} days: ${percent(first)} to ${percent(last)}`;
  return (
    <span title={label}>
      <svg width={width} height={height} role="img" aria-label={label}>
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      <span className="text-muted"> {percent(first)} to {percent(last)}</span>
    </span>
  );
}

function StateCell({ row }: { row: SourceRow }) {
  if (row.state === 'ok') return <Badge>ok</Badge>;
  if (row.state === 'failed') return <Badge>{`failed: ${row.failure ?? 'unknown'}`}</Badge>;
  return <Badge>no data</Badge>;
}

function Counts({ counts }: { counts: Record<string, number> }) {
  const entries = Object.entries(counts);
  if (entries.length === 0) return <span className="text-muted">none</span>;
  return (
    <span>
      {entries.map(([name, n]) => `${name} ${n}`).join(', ')}
    </span>
  );
}

export function SourceTable({ sources }: { sources: SourceRow[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left">
          <th>Source</th>
          <th>State</th>
          <th>Last census</th>
          <th>Counts by class</th>
          <th>Unknown share</th>
          <th>Trend (30 days)</th>
        </tr>
      </thead>
      <tbody>
        {sources.map((row) => {
          const href = webHref(row.publisherPage);
          return (
            <tr key={row.key}>
              <td>
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {row.name}
                  </a>
                ) : (
                  row.name
                )}
              </td>
              <td>
                <StateCell row={row} />
              </td>
              <td>{row.takenAt ? row.takenAt.slice(0, 10) : 'never'}</td>
              <td>
                <Counts counts={row.counts} />
              </td>
              <td>{percent(row.unknownShare)}</td>
              <td>
                <Trend points={row.trend} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
