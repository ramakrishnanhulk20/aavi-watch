// Vitest's default of 5 seconds is too short for a test that starts a shell or a process on a slow Windows disk.
// Set per test or per describe. The global vitest setting stays as it is.
export const PROCESS_TEST_TIMEOUT = 30_000;
