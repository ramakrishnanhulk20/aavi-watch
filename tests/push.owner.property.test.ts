// Property 32: the push accepts a staged pair only if both files are regular, unlinked, under the size cap and owned by the given uid.
// A normal user cannot make root-owned files, so the test uses its own uid as owner and uid + 1 as the wrong one. Same path as `--owner-uid 0`.
// Skipped on Windows, which has no uid and needs rights for links.
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";
import { parseArgs } from "../src/push/args.js";
import { MAX_FILE_BYTES, readInput } from "../src/push/safeFile.js";

const isWindows = process.platform === "win32";
const base = mkdtempSync(join(tmpdir(), "push-owner-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));

type Shape = "regular" | "link" | "folder" | "missing";
const shapes: Shape[] = ["regular", "link", "folder", "missing"];

let counter = 0;
const plant = (shape: Shape, size: number): string => {
  const dir = join(base, `case-${counter++}`);
  mkdirSync(dir);
  const path = join(dir, "f.jsonl");
  if (shape === "regular") writeFileSync(path, Buffer.alloc(size, 0x61));
  if (shape === "link") {
    writeFileSync(join(dir, "real"), "x");
    symlinkSync(join(dir, "real"), path);
  }
  if (shape === "folder") mkdirSync(path);
  return path;
};

describe("push owner check (Requirements 10.1, 10.8)", () => {
  it("parses --owner-uid 0 for the staged pair", () => {
    expect(parseArgs(["--data", "/var/lib/aavi-census/staging", "--owner-uid", "0"])).toEqual({
      data: "/var/lib/aavi-census/staging",
      ownerUid: 0,
    });
  });

  it.skipIf(isWindows)("Property 32: a staged pair is accepted only when both files pass", async () => {
    // **Validates: Requirements 10.8, 10.9**
    const me = process.getuid?.() ?? 0;
    const file = fc.record({
      shape: fc.constantFrom(...shapes),
      size: fc.integer({ min: 0, max: 4096 }),
      ownerMatches: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(file, file, async (a, b) => {
        const expectedOk = (f: typeof a): boolean => f.shape === "regular" && f.ownerMatches;
        const accepted: boolean[] = [];
        for (const f of [a, b]) {
          const path = plant(f.shape, f.size);
          const uid = f.ownerMatches ? me : me + 1;
          const result = await readInput(path, uid);
          accepted.push(result.ok);
          if (result.ok) {
            expect(result.bytes.length).toBeLessThanOrEqual(MAX_FILE_BYTES);
            expect(result.bytes.length).toBe(f.size);
          }
          expect(result.ok).toBe(expectedOk(f));
        }
        expect(accepted.every(Boolean)).toBe(expectedOk(a) && expectedOk(b));
      }),
      { numRuns: 100 },
    );
  });

  it.skipIf(isWindows)("a regular file owned by someone else is refused as wrong-owner", async () => {
    const path = plant("regular", 10);
    const result = await readInput(path, statSync(path).uid + 1);
    expect(result).toEqual({ ok: false, reason: "wrong-owner" });
  });
});
