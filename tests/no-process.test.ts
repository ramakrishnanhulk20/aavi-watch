// Does not cover: src/census.ts (which may use process), behavior of run(), or any other source file.
// It only scans the text of src/run.ts.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("src/run.ts", () => {
  it("contains no reference to process, cwd or env", async () => {
    const text = (await readFile(new URL("../src/run.ts", import.meta.url), "utf8")).toLowerCase();
    expect(text).not.toContain("process");
    expect(text).not.toContain("cwd");
    expect(text).not.toContain("env");
  });
});
