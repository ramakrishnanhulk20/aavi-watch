const MS_PER_HOUR = 3_600_000;

// Strictly greater than: a reading exactly `hours` old is not yet stale.
export function isStale(newestTakenAt: string, now: Date, hours = 36): boolean {
  return now.getTime() - new Date(newestTakenAt).getTime() > hours * MS_PER_HOUR;
}

// Strict equality so a missing or non-boolean field never shows the banner.
export function isPaused(job: { auto_paused: boolean }): boolean {
  return job.auto_paused === true;
}
