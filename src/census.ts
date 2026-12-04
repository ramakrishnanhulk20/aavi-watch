import * as sources from '@aavi/sources';
import { appFolderFromUrl, realFiles, run } from './run.js';

try {
  process.exitCode = await run({
    registry: sources.specs,
    census: sources.census,
    queryFieldList: sources.queryFieldList,
    countDrops: sources.countDrops,
    appFolder: appFolderFromUrl(import.meta.url),
    out: (line) => console.log(line),
    files: realFiles(),
  });
} catch {
  // Any rejection from run (for example out throwing on the success line)
  // sets exit code 1 and prints nothing.
  process.exitCode = 1;
}
