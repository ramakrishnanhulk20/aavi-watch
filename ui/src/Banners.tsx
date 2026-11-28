import { Btn, Card } from '@kirocrew/app-sdk/ui';

export interface JobStatus {
  last_status: string | null;
  last_error: string | null;
  auto_paused: boolean;
  consecutive_failures: number | null;
}

export function StaleBanner({ newestTakenAt }: { newestTakenAt: string }) {
  return (
    <Card>
      <strong>Source stale.</strong> The newest census line is from {newestTakenAt.slice(0, 10)}, more than 36
      hours ago.
    </Card>
  );
}

export function PausedBanner({
  job,
  busy,
  onResume,
}: {
  job: JobStatus;
  busy: boolean;
  onResume: () => void;
}) {
  return (
    <Card>
      <strong>Job paused.</strong> The daily census is paused
      {job.consecutive_failures !== null ? ` after ${job.consecutive_failures} failed runs` : ''}.
      {job.last_error ? ` Last error: ${job.last_error}` : ''}{' '}
      <Btn onClick={onResume} disabled={busy}>
        Resume
      </Btn>
    </Card>
  );
}
