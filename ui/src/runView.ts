export type RunView =
  | { kind: 'end'; key: string; runKind: string; endedAt: string }
  | {
      kind: 'pr';
      request: string | undefined;
      branch: string | undefined;
      startedAt: string | undefined;
      pullRequestUrl: string | undefined;
      failureKind: string | undefined;
    }
  | { kind: 'other' };

type Obj = Record<string, unknown>;

const END_KIND = 'fix-end';
const PR_FIELDS = ['request', 'branch', 'startedAt', 'endedAt', 'pullRequestUrl', 'failureKind'] as const;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

// An End_Line carries the status Crew reported for the last finished run, which
// can belong to an earlier run. The view leaves it out on purpose.
export function toRunView(record: unknown): RunView {
  try {
    if (isObj(record)) {
      if (record.kind === END_KIND) {
        return { kind: 'end', key: str(record.key) ?? '', runKind: END_KIND, endedAt: str(record.at) ?? '' };
      }
      if (record.kind === undefined && PR_FIELDS.some((f) => typeof record[f] === 'string')) {
        return {
          kind: 'pr',
          request: str(record.request),
          branch: str(record.branch),
          startedAt: str(record.startedAt),
          pullRequestUrl: str(record.pullRequestUrl),
          failureKind: str(record.failureKind),
        };
      }
    }
  } catch {
    // A hostile getter or proxy lands here. The record is shown as other.
  }
  return { kind: 'other' };
}
