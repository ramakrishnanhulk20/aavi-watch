import { Card, CardTitle, EmptyState } from '@kirocrew/app-sdk/ui';

// The backend keeps only scalar fields of each run record, so the pull request
// link and the failure kind arrive as flat fields.
export interface AgentRun {
  request?: string;
  branch?: string;
  startedAt?: string;
  endedAt?: string;
  pullRequestUrl?: string;
  failureKind?: string;
}

function webHref(url: string | undefined): string | null {
  return url !== undefined && /^https:\/\//i.test(url) ? url : null;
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
            const { request, branch, startedAt, pullRequestUrl, failureKind } = run;
            const href = webHref(pullRequestUrl);
            return (
              <li key={`${startedAt ?? ''}-${i}`}>
                <strong>{request ?? 'unknown request'}</strong>
                {branch ? ` on ${branch}` : ''}
                {startedAt ? `, started ${startedAt.slice(0, 16).replace('T', ' ')}` : ''}
                {': '}
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    pull request
                  </a>
                ) : (
                  `failed${failureKind ? `: ${failureKind}` : ''}`
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
