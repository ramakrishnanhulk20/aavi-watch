import { appFolderFromUrl, realFiles, run } from './run.js';

try {
  process.exitCode = await run({
    loadSources: () => import('@aavi/sources'),
    appFolder: appFolderFromUrl(import.meta.url),
    out: (line) => console.log(line),
    files: realFiles(),
  });
} catch {
  // Any rejection from run (for example out throwing on the success line)
  // sets exit code 1 and prints nothing.
  process.exitCode = 1;
}
