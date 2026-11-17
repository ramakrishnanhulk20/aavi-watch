// Does not cover: run(), the log file, the entry file, or the build output.
// It only calls appFolderFromUrl on its own; it never changes the working directory or the environment.
import fc from "fast-check";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "vitest";
import { appFolderFromUrl } from "../src/run.js";

const alnum = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
const inner = [...alnum, " ", "-", "_", "#", "%", "+"];

// A folder name that is valid on Windows and POSIX: starts and ends with a letter or digit.
const segment = fc
  .tuple(fc.constantFrom(...alnum), fc.array(fc.constantFrom(...inner), { maxLength: 10 }), fc.constantFrom(...alnum))
  .map(([a, mid, z]) => a + mid.join("") + z);

const root = process.platform === "win32" ? "C:\\" : "/";

const genFolder = fc.array(segment, { maxLength: 5 }).map((segs) => join(root, ...segs));

describe("appFolderFromUrl", () => {
  // Feature: crew-app, Property 6: App folder is the folder above dist
  // **Validates: Requirements 3.1, 3.2**
  it("returns the folder above dist for any absolute folder", () => {
    fc.assert(
      fc.property(genFolder, (folder) => {
        const url = pathToFileURL(join(folder, "dist", "census.mjs")).href;
        return appFolderFromUrl(url) === folder;
      }),
      { numRuns: 100 },
    );
  });
});
