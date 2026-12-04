import { Card, CardTitle, EmptyState } from '@kirocrew/app-sdk/ui';
import { toRunView, type RunView } from './runView';

// The backend keeps only scalar fields of each run record, so the pull request
// link and the failure kind arrive as flat fields. An End_Line arrives in the
// same list with its own fields.
export interface AgentRun {
  request?: string;
  branch?: string;
  startedAt?: string;
  endedAt?: string;
  pullRequestUrl?: string;
  failureKind?: string;
  at?: string;
  key?: string;
  kind?: string;
  status?: string;
}

function webHref(url: string | undefined): string | null {
  return url !== undefined && /^https:\/\//i.test(url) ? url : null;
}

function when(t: string): string {
  return t.slice(0, 16).replace('T', ' ');
}

function Entry({ view }: { view: RunView }) {
  if (view.kind === 'end') {
    return (
      <>
        <strong>Run ended</strong>
        {` ${view.key}, ${view.runKind}`}
        {view.endedAt ? `, ${when(view.endedAt)}` : ''}
      </>
    );
  }
  if (view.kind === 'pr') {
    const { request, branch, startedAt, pullRequestUrl, failureKind } = view;
    const href = webHref(pullRequestUrl);
    return (
      <>
        <strong>{request ?? 'unknown request'}</strong>
        {branch ? ` on ${branch}` : ''}
        {startedAt ? `, started ${when(startedAt)}` : ''}
        {': '}
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            pull request
          </a>
        ) : (
          `failed${failureKind ? `: ${failureKind}` : ''}`
        )}
      </>
    );
  }
  return <strong>unrecognized run record</strong>;
}

export function RunList({ runs }: { runs: AgentRun[] }) {
  return (
    <Card>
      <CardTitle>Agent runs</CardTitle>
      {runs.length === 0 ? (
        <EmptyState title="No agent runs" description="No onboarding or fix run has been recorded." />
      ) : (
        <ul>
          {runs.map((run, i) => {
            const view = toRunView(run);
            return (
              <li key={`${i}`} data-kind={view.kind}>
                <Entry view={view} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
