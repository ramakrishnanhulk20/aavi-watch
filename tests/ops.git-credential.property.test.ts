// Property 8: the credential helper answers only for github.com.
// Runs the real script in a child process, so a main guard or parser change cannot hide from it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const sourceScript = join(dirname(fileURLToPath(import.meta.url)), "..", "ops", "git-credential-aavi-bot");
const token = "ghs_testtoken1234567890";

let dir: string;
let script: string;
let tokenFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "aavi-cred-"));
  tokenFile = join(dir, "token");
  script = sourceScript;
  writeFileSync(tokenFile, `${token}\n`);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runHelper(operation: string, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, operation], {
      env: { ...process.env, AAVI_BOT_TOKEN_FILE: tokenFile },
      stdio: ["pipe", "pipe", "ignore"],
    });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", () => resolve(out));
    child.stdin.on("error", () => {});
    child.stdin.end(request);
  });
}

const request = (protocol: string, host: string) => `protocol=${protocol}\nhost=${host}\n\n`;
const answer = `username=x-access-token\npassword=${token}\n`;

const noLineBreak = fc.string({ maxLength: 30 }).filter((s) => !s.includes("\n"));
const hostArb = fc.oneof(
  fc.constant("github.com"),
  fc.constant("GitHub.com"),
  fc.constant("GITHUB.COM"),
  fc.constant("notgithub.com"),
  fc.constant("github.com.evil.example"),
  fc.constant(""),
  noLineBreak,
  noLineBreak.map((s) => `github.com${s}`),
  noLineBreak.map((s) => `${s}github.com`),
);

describe("git credential helper", () => {
  it("answers for github.com over https and for no other host", async () => {
    await fc.assert(
      fc.asyncProperty(hostArb, async (host) => {
        const out = await runHelper("get", request("https", host));
        expect(out).toBe(host === "github.com" ? answer : "");
      }),
      { numRuns: 100 },
    );
  }, 120_000);

  it("prints nothing for another protocol or another operation", async () => {
    const protocolArb = fc
      .string({ maxLength: 10 })
      .filter((s) => !s.includes("\n") && s !== "https");
    await fc.assert(
      fc.asyncProperty(protocolArb, async (protocol) => {
        expect(await runHelper("get", request(protocol, "github.com"))).toBe("");
      }),
      { numRuns: 20 },
    );
    for (const op of ["store", "erase", "", "GET"]) {
      expect(await runHelper(op, request("https", "github.com"))).toBe("");
    }
  }, 120_000);
}, PROCESS_TEST_TIMEOUT);
