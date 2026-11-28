import { useAppApi } from '@kirocrew/app-sdk';
import { Card, CardTitle, EmptyState, PageHeader, Skeleton } from '@kirocrew/app-sdk/ui';
import { useCallback, useEffect, useState } from 'react';
import { PausedBanner, StaleBanner, type JobStatus } from './Banners';
import { FlagList, type FlagsById } from './FlagList';
import { RunList, type AgentRun } from './RunList';
import { isPaused, isStale } from './rules';
import { SourceTable, type SourceRow } from './SourceTable';

// Paths are the ones allowed by permissions.api in app.json.
const BASE = '/api/apps/aavi-watch';

interface PageData {
  sources: SourceRow[];
  flags: FlagsById;
  runs: AgentRun[];
  job: JobStatus | null;
}

function newestTakenAt(sources: SourceRow[]): string | null {
  let newest: string | null = null;
  for (const { takenAt } of sources) {
    if (takenAt !== null && (newest === null || takenAt > newest)) newest = takenAt;
  }
  return newest;
}

export default function Page() {
  const api = useAppApi();
  const [data, setData] = useState<PageData | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [summary, flags, runs, job] = (await Promise.all([
        api.get(`${BASE}/summary`),
        api.get(`${BASE}/flags`),
        api.get(`${BASE}/runs`),
        api.get(`${BASE}/job`),
      ])) as [{ sources: SourceRow[] }, { flags: FlagsById }, { runs: AgentRun[] }, JobStatus];
      setData({ sources: summary.sources, flags: flags.flags, runs: runs.runs, job });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const resume = useCallback(async () => {
    setBusyId('resume');
    try {
      await api.post(`${BASE}/resume`, {});
    } catch {
      // The reload below shows the job's true state either way.
    }
    setBusyId(null);
    await load();
  }, [api, load]);

  const clear = useCallback(
    async (key: string) => {
      setBusyId(key);
      try {
        await api.post(`${BASE}/clear-flag`, { key });
      } catch {
        // The reload below shows whether the flag is still set.
      }
      setBusyId(null);
      await load();
    },
    [api, load],
  );

  if (failed && data === null) {
    return (
      <>
        <PageHeader title="Aavi Watch" subtitle="Daily lead service line census" />
        <EmptyState title="Could not load" description="The dashboard routes did not answer." />
      </>
    );
  }
  if (data === null) {
    return (
      <>
        <PageHeader title="Aavi Watch" subtitle="Daily lead service line census" />
        <Skeleton className="h-40" />
      </>
    );
  }

  const newest = newestTakenAt(data.sources);
  const stale = newest !== null && isStale(newest, new Date());
  const paused = data.job !== null && isPaused(data.job);
  const nameOf = (id: string) => data.sources.find((s) => s.key === id)?.name ?? id;

  return (
    <>
      <PageHeader title="Aavi Watch" subtitle="Daily lead service line census" />
      <div className="px-6 pb-8 overflow-y-auto flex-1 min-h-0">
        {stale && newest !== null ? <StaleBanner newestTakenAt={newest} /> : null}
        {paused && data.job !== null ? (
          <PausedBanner job={data.job} busy={busyId === 'resume'} onResume={() => void resume()} />
        ) : null}
        <Card>
          <CardTitle>Sources</CardTitle>
          {data.sources.length === 0 ? (
            <EmptyState title="No sources" description="The census has not written a source list yet." />
          ) : (
            <SourceTable sources={data.sources} />
          )}
        </Card>
        <FlagList flags={data.flags} nameOf={nameOf} busyId={busyId} onClear={(id) => void clear(id)} />
        <RunList runs={data.runs} />
      </div>
    </>
  );
}
