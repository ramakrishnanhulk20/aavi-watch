// Does not cover: run(), failure injection, or the in-memory file seam.
// It is one example of realFiles() on a real disk, in a temp folder.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { realFiles } from "../src/run.js";

describe("realFiles", () => {
  it("reports null for a missing file, rolls back an append, and removes a missing file quietly", async () => {
    const dir = await mkdtemp(join(tmpdir(), "aavi-real-files-"));
    try {
      const files = realFiles();
      const missing = join(dir, "missing.jsonl");
      expect(await files.size(missing)).toBeNull();

      const path = join(dir, "census.jsonl");
      const original = Buffer.from('{"a":1}\n{"b":"é"}\n', "utf8");
      await writeFile(path, original);

      const before = await files.size(path);
      expect(before).toBe(original.length);
      const line = '{"c":2}\n';
      const written = await files.append(path, line);
      expect(written).toBe(Buffer.byteLength(line));
      expect(await files.size(path)).toBe(original.length + written);

      await files.truncate(path, before as number);
      expect((await readFile(path)).equals(original)).toBe(true);

      await expect(files.remove(missing)).resolves.toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
