// Checks that mint-token never writes through a planted link and refuses an unsafe pass folder.
// One test uses a real symlink on disk; the rest use a fake file system that models links.
import { generateKeyPairSync } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const modulePath = "../ops/mint-token.mjs";
const mod = (await import(/* @vite-ignore */ modulePath)) as {
  mint: (deps: Record<string, unknown>) => Promise<number>;
  realDeps: Record<string, unknown>;
  TOKEN_PATH: string;
  EXPIRES_PATH: string;
};
const { mint } = mod;

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const GID = 1001;
const TOKEN = "ghs_abcdefghijklmnopqrstuvwxyz0123";
const EXPIRES = "2030-01-01T00:00:00.000Z";
const DIR = "/run/aavi-bot";

type Node =
  | { type: "file"; data: string; uid: number; gid: number; mode: number }
  | { type: "dir"; uid: number; gid: number; mode: number }
  | { type: "link"; target: string };

function enoent(): Error {
  return Object.assign(new Error("ENOENT"), { code: "ENOENT" });
}

function makeFs(nodes: Map<string, Node>) {
  const parent = (p: string) => p.slice(0, p.lastIndexOf("/"));
  // A link in the folder position sends the file to the link's target folder.
  const viaFolder = (p: string) => {
    const dir = nodes.get(parent(p));
    return dir?.type === "link" ? `${dir.target}/${p.slice(p.lastIndexOf("/") + 1)}` : p;
  };
  const follow = (p: string): string => {
    const real = viaFolder(p);
    const n = nodes.get(real);
    return n?.type === "link" ? follow(n.target) : real;
  };
  const hooks: { afterUnlink?: (path: string) => void } = {};
  const calls: string[] = [];
  const api = {
    async lstat(p: string) {
      const n = nodes.get(p);
      if (!n) throw enoent();
      return {
        isDirectory: () => n.type === "dir",
        isSymbolicLink: () => n.type === "link",
        uid: n.type === "link" ? 0 : n.uid,
        gid: n.type === "link" ? GID : n.gid,
        mode: n.type === "link" ? 0o120777 : n.mode,
      };
    },
    async mkdir(p: string, opts: { mode: number }) {
      calls.push(`mkdir ${p}`);
      nodes.set(p, { type: "dir", uid: 0, gid: 0, mode: opts.mode });
    },
    async writeFile(p: string, data: string, opts: { mode: number; flag?: string }) {
      calls.push(`write ${p}`);
      const real = viaFolder(p);
      if (opts.flag === "wx" && nodes.has(real)) throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
      const target = follow(p);
      const old = nodes.get(target);
      nodes.set(target, { type: "file", data, uid: old?.type === "file" ? old.uid : 0, gid: 0, mode: opts.mode });
    },
    async chmod(p: string, mode: number) {
      const n = nodes.get(follow(p));
      if (n && n.type !== "link") n.mode = mode;
    },
    async chown(p: string, uid: number, gid: number) {
      const n = nodes.get(follow(p));
      if (n && n.type !== "link") {
        n.uid = uid;
        n.gid = gid;
      }
    },
    async rename(from: string, to: string) {
      const n = nodes.get(viaFolder(from));
      if (!n) throw enoent();
      nodes.delete(viaFolder(from));
      nodes.set(viaFolder(to), n);
    },
    async unlink(p: string) {
      const real = viaFolder(p);
      if (!nodes.has(real)) throw enoent();
      nodes.delete(real);
      hooks.afterUnlink?.(real);
    },
  };
  return { api, hooks, calls };
}

function setup(nodes: Map<string, Node>, dir = DIR) {
  const fake = makeFs(nodes);
  const lines: string[] = [];
  const deps = {
    ...fake.api,
    dir,
    async readFile(path: string) {
      if (path === "/etc/group") return `root:x:0:\nubuntu:x:${GID}:\n`;
      if (path.endsWith(".pem")) return privateKey;
      return JSON.stringify({ appId: "123", installationId: "456" });
    },
    now: () => 1_800_000_000_000,
    out: (l: string) => lines.push(l),
    async post() {
      return { status: 201, text: JSON.stringify({ token: TOKEN, expires_at: EXPIRES }) };
    },
  };
  return { deps, lines, ...fake };
}

const goodDir = (over: Partial<{ uid: number; gid: number; mode: number }> = {}): Node => ({
  type: "dir",
  uid: 0,
  gid: GID,
  mode: 0o40750,
  ...over,
});
const canary = (): Node => ({ type: "file", data: "keep me", uid: 5, gid: 5, mode: 0o600 });
const canaryData = (nodes: Map<string, Node>) => {
  const n = nodes.get("/etc/victim");
  return n?.type === "file" ? n.data : undefined;
};

describe("mint-token path safety, fake file system", () => {
  it("writes both files and creates the folder when it is missing", async () => {
    const nodes = new Map<string, Node>();
    const { deps, lines, calls } = setup(nodes);
    expect(await mint(deps)).toBe(0);
    expect(calls).toContain(`mkdir ${DIR}`);
    expect((nodes.get(`${DIR}/token`) as { data: string }).data).toBe(TOKEN);
    expect((nodes.get(`${DIR}/token.expires`) as { data: string }).data).toBe(EXPIRES);
    expect(lines).toEqual(["mint-token: ok"]);
  });

  it("removes a leftover link at the temp name and leaves its target alone", async () => {
    const nodes = new Map<string, Node>([
      [DIR, goodDir()],
      ["/etc/victim", canary()],
      [`${DIR}/token.tmp`, { type: "link", target: "/etc/victim" }],
    ]);
    const { deps } = setup(nodes);
    expect(await mint(deps)).toBe(0);
    expect(canaryData(nodes)).toBe("keep me");
    expect((nodes.get(`${DIR}/token`) as { data: string }).data).toBe(TOKEN);
  });

  it("fails with write-failed when a link appears at the temp name after the unlink", async () => {
    const nodes = new Map<string, Node>([
      [DIR, goodDir()],
      ["/etc/victim", canary()],
    ]);
    const { deps, lines, hooks } = setup(nodes);
    hooks.afterUnlink = (path) => {
      hooks.afterUnlink = undefined;
      if (path === `${DIR}/token.tmp`) nodes.set(path, { type: "link", target: "/etc/victim" });
    };
    nodes.set(`${DIR}/token.tmp`, { type: "link", target: "/etc/victim" });
    expect(await mint(deps)).toBe(1);
    expect(lines).toEqual(["mint-token: fail write-failed"]);
    expect(canaryData(nodes)).toBe("keep me");
    expect(nodes.has(`${DIR}/token.tmp`)).toBe(false);
  });

  it("replaces a link at the token name without writing through it", async () => {
    const nodes = new Map<string, Node>([
      [DIR, goodDir()],
      ["/etc/victim", canary()],
      [`${DIR}/token`, { type: "link", target: "/etc/victim" }],
    ]);
    const { deps } = setup(nodes);
    expect(await mint(deps)).toBe(0);
    expect(canaryData(nodes)).toBe("keep me");
    expect(nodes.get(`${DIR}/token`)?.type).toBe("file");
  });

  const unsafe: [string, () => Map<string, Node>][] = [
    [
      "the folder is a link",
      () =>
        new Map<string, Node>([
          [DIR, { type: "link", target: "/etc/elsewhere" }],
          ["/etc/elsewhere", goodDir()],
          ["/etc/victim", canary()],
          ["/etc/elsewhere/token", canary()],
        ]),
    ],
    ["the folder is writable by group", () => new Map<string, Node>([[DIR, goodDir({ mode: 0o40770 })], ["/etc/victim", canary()]])],
    ["the folder is writable by others", () => new Map<string, Node>([[DIR, goodDir({ mode: 0o40757 })], ["/etc/victim", canary()]])],
    ["the folder is owned by another uid", () => new Map<string, Node>([[DIR, goodDir({ uid: 1001 })], ["/etc/victim", canary()]])],
    ["the folder has another group", () => new Map<string, Node>([[DIR, goodDir({ gid: 0 })], ["/etc/victim", canary()]])],
    ["the folder is a plain file", () => new Map<string, Node>([[DIR, canary()], ["/etc/victim", canary()]])],
  ];

  for (const [name, build] of unsafe) {
    it(`writes nothing and fails with write-failed when ${name}`, async () => {
      const nodes = build();
      const before = new Map(nodes);
      const { deps, lines, calls } = setup(nodes);
      expect(await mint(deps)).toBe(1);
      expect(lines).toEqual(["mint-token: fail write-failed"]);
      expect(calls.filter((c) => c.startsWith("write "))).toEqual([]);
      expect(canaryData(nodes)).toBe("keep me");
      expect([...nodes.keys()].sort()).toEqual([...before.keys()].sort());
    });
  }
});

describe("mint-token path safety, real file system", () => {
  it("does not write through a real symlink planted at the temp name", async (ctx) => {
    const root = mkdtempSync(join(tmpdir(), "mint-real-"));
    try {
      const dir = join(root, "aavi-bot");
      mkdirSync(dir);
      chmodSync(dir, 0o750);
      const victim = join(root, "victim");
      writeFileSync(victim, "keep me");
      try {
        symlinkSync(victim, join(dir, "token.tmp"));
      } catch {
        ctx.skip("this OS refused to create a symlink (Windows needs developer mode or admin)");
        return;
      }
      if (typeof process.getuid !== "function" || typeof process.getgid !== "function") {
        ctx.skip("this OS has no uid or gid to compare against");
        return;
      }
      const uid = process.getuid();
      const gid = process.getgid();
      const lines: string[] = [];
      const deps = {
        ...mod.realDeps,
        dir,
        rootUid: uid,
        lstat: fsp.lstat,
        async readFile(path: string, enc?: string) {
          if (path === "/etc/group") return `ubuntu:x:${gid}:\n`;
          if (path.endsWith(".pem")) return privateKey;
          if (path.endsWith(".json")) return JSON.stringify({ appId: "123", installationId: "456" });
          return fsp.readFile(path, enc as BufferEncoding);
        },
        now: () => 1_800_000_000_000,
        out: (l: string) => lines.push(l),
        async post() {
          return { status: 201, text: JSON.stringify({ token: TOKEN, expires_at: EXPIRES }) };
        },
      };
      await mint(deps);
      expect(readFileSync(victim, "utf8")).toBe("keep me");
      expect(lstatSync(join(dir, "token")).isSymbolicLink()).toBe(false);
      expect(readFileSync(join(dir, "token"), "utf8")).toBe(TOKEN);
      expect(existsSync(join(dir, "token.tmp"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
