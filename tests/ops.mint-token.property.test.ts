// Property 7: the mint-token script never prints secret material and only asks for the one fixed scope.
// Does not cover: the real network, the real filesystem or the systemd timer.
import { generateKeyPairSync } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

const modulePath = "../ops/mint-token.mjs";
const { mint } = (await import(/* @vite-ignore */ modulePath)) as {
  mint: (deps: Record<string, unknown>) => Promise<number>;
};

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const FIXED_BODY = {
  repositories: ["aavi"],
  permissions: { contents: "write", pull_requests: "write" },
};

const idArb = fc.integer({ min: 1, max: 2_000_000_000 }).map(String);
const tokenArb = fc.stringMatching(/^ghs_[A-Za-z0-9]{20,40}$/);
const gidArb = fc.integer({ min: 1, max: 65_000 });
const failureArb = fc.constantFrom(
  "ok",
  "status",
  "post-throws",
  "bad-json",
  "write-throws",
  "read-throws",
  "bad-config",
);

describe("mint-token script", () => {
  it("never prints secrets, requests one fixed scope and writes mode 0o640", async () => {
    await fc.assert(
      fc.asyncProperty(
        idArb,
        idArb,
        tokenArb,
        gidArb,
        failureArb,
        fc.integer({ min: 1_600_000_000_000, max: 2_000_000_000_000 }),
        async (appId, installationId, token, gid, scenario, nowMs) => {
          const bodies: string[] = [];
          const writes: { path: string; data: unknown; mode: unknown }[] = [];
          const lines: string[] = [];
          let jwt = "";
          const expiresAt = new Date(nowMs + 3_600_000).toISOString();

          const deps = {
            async readFile(path: string) {
              if (scenario === "read-throws") throw new Error(`cannot read ${privateKey}`);
              if (path === "/etc/group") return `root:x:0:\nubuntu:x:${gid}:\n`;
              if (path.endsWith(".pem")) return privateKey;
              if (scenario === "bad-config") return JSON.stringify({ appId: "x y", installationId });
              return JSON.stringify({ appId, installationId });
            },
            async writeFile(path: string, data: unknown, opts: { mode?: number }) {
              if (scenario === "write-throws") throw new Error(`disk full ${token}`);
              writes.push({ path, data, mode: opts?.mode });
            },
            async lstat() {
              return { isDirectory: () => true, isSymbolicLink: () => false, uid: 0, gid, mode: 0o40750 };
            },
            async mkdir() {},
            async chmod() {},
            async chown() {},
            async rename() {},
            async unlink() {},
            now: () => nowMs,
            out: (line: string) => {
              lines.push(line);
            },
            async post(url: string, req: { headers: Record<string, string>; body: string }) {
              bodies.push(req.body);
              jwt = req.headers.authorization.replace(/^Bearer /, "");
              if (scenario === "post-throws") throw new Error(`network ${url} ${jwt}`);
              if (scenario === "status") return { status: 403, text: `denied ${token}` };
              if (scenario === "bad-json") return { status: 201, text: `not json ${token}` };
              return { status: 201, text: JSON.stringify({ token, expires_at: expiresAt }) };
            },
          };

          const code = await mint(deps);

          for (const body of bodies) expect(JSON.parse(body)).toEqual(FIXED_BODY);
          for (const w of writes) expect(w.mode).toBe(0o640);
          for (const w of writes) expect(w.path).toMatch(/^\/run\/aavi-bot\/token(\.expires)?\.tmp$/);

          const output = lines.join("\n");
          expect(output).not.toContain(privateKey);
          expect(output).not.toContain(privateKey.replace(/-----[A-Z ]+-----|\s/g, ""));
          expect(output).not.toContain(token);
          if (jwt) expect(output).not.toContain(jwt);
          expect(output).not.toContain("http");

          if (scenario === "ok") {
            expect(code).toBe(0);
            expect(bodies).toHaveLength(1);
            expect(writes.map((w) => w.data)).toEqual([token, expiresAt]);
          } else {
            expect(code).not.toBe(0);
            expect(lines).toHaveLength(1);
            expect(lines[0]).toMatch(/^mint-token: fail [a-z-]+$/);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
