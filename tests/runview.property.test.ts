// The page's React and SDK modules are supplied by Crew at load time and are not installed here.
// This test bundles the real ui/src/RunList.tsx and swaps those two modules for plain-object
// stand-ins, then walks the resulting element tree.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

interface Host {
  tag: string;
  props: Record<string, unknown>;
  children: Array<Host | string>;
}

type RunListFn = (props: { runs: unknown[] }) => unknown;
type ToRunViewFn = (record: unknown) => { kind: string };

const JSX_RUNTIME = `
export const Fragment = Symbol('fragment');
export function jsx(type, props, key) { return { type, props, key }; }
export const jsxs = jsx;
`;

const SDK_UI = `
export const Card = (p) => ({ type: 'div', props: { children: p.children } });
export const CardTitle = (p) => ({ type: 'h3', props: { children: p.children } });
export const EmptyState = (p) => ({ type: 'p', props: { children: [p.title, p.description] } });
`;

let RunList: RunListFn;
let toRunView: ToRunViewFn;
let tmp: string;
const FRAGMENT_NAME = "Symbol(fragment)";

async function bundle(entry: string, name: string): Promise<Record<string, unknown>> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    jsx: "automatic",
    logLevel: "silent",
    plugins: [
      {
        name: "stand-ins",
        setup(b) {
          b.onResolve({ filter: /^(react\/jsx-runtime|@kirocrew\/app-sdk\/ui)$/ }, (a) => ({
            path: a.path,
            namespace: "stand-in",
          }));
          b.onLoad({ filter: /.*/, namespace: "stand-in" }, (a) => ({
            contents: a.path === "react/jsx-runtime" ? JSX_RUNTIME : SDK_UI,
            loader: "js",
          }));
        },
      },
    ],
  });
  const file = join(tmp, name);
  writeFileSync(file, result.outputFiles[0]!.text);
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as Record<string, unknown>;
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "run-view-"));
  RunList = (await bundle("ui/src/RunList.tsx", "RunList.mjs")).RunList as RunListFn;
  toRunView = (await bundle("ui/src/runView.ts", "runView.mjs")).toRunView as ToRunViewFn;
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function expand(node: unknown): Array<Host | string> {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string") return [node];
  if (typeof node === "number") return [String(node)];
  if (Array.isArray(node)) return node.flatMap(expand);
  const el = node as { type: unknown; props: Record<string, unknown> };
  if (typeof el.type === "function") return expand((el.type as (p: unknown) => unknown)(el.props));
  if (typeof el.type === "symbol" && String(el.type) === FRAGMENT_NAME) return expand(el.props.children);
  const { children, ...props } = el.props;
  return [{ tag: String(el.type), props, children: expand(children) }];
}

function text(n: Host | string): string {
  return typeof n === "string" ? n : n.children.map(text).join("");
}

function all(n: Host | string, pred: (h: Host) => boolean): Host[] {
  if (typeof n === "string") return [];
  return [...(pred(n) ? [n] : []), ...n.children.flatMap((c) => all(c, pred))];
}

function render(runs: unknown[]): string[] {
  const root = expand({ type: RunList, props: { runs } })[0] as Host;
  return all(root, (h) => h.tag === "li").map(text);
}

const keyArb = fc.stringMatching(/^[0-9a-f]{3,10}$/);
const timeArb = fc.date({ min: new Date("2020-01-01"), max: new Date("2040-01-01"), noInvalidDate: true }).map((d) => d.toISOString());
const statusArb = fc.constantFrom("ok", "failed", "error", "cancelled", "success");
const endArb = fc.record({ at: timeArb, key: keyArb, kind: fc.constant("fix-end"), status: statusArb, startedAt: timeArb });
const prArb = fc.record({
  request: keyArb,
  branch: keyArb,
  startedAt: timeArb,
  pullRequestUrl: fc.constant("https://example.com/pr/1"),
});
const failedArb = fc.record({ request: keyArb, startedAt: timeArb, failureKind: fc.constantFrom("timeout", "refused") });

describe("RunList rendering", () => {
  // Feature: crew-fixes-2, Property 48: an End_Line is shown as the end of a run, never as a failure
  // **Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5**
  it("toRunView never throws for any JSON value", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        expect(() => toRunView(v)).not.toThrow();
        expect(["end", "pr", "other"]).toContain(toRunView(v).kind);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("shows an End_Line with key, kind and end time, and neither failed, unknown request nor the status", () => {
    fc.assert(
      fc.property(endArb, (end) => {
        const [line] = render([end]);
        expect(line).toContain("Run ended");
        expect(line).toContain(end.key);
        expect(line).toContain(end.kind);
        expect(line).toContain(end.at.slice(0, 16).replace("T", " "));
        expect(line).not.toContain("failed");
        expect(line).not.toContain("unknown request");
        expect(line).not.toContain(end.status);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("shows every other shape by its own rule", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(endArb, prArb, failedArb, fc.jsonValue()), { maxLength: 8 }), (runs) => {
        const lines = render(runs);
        expect(lines).toHaveLength(runs.length);
        runs.forEach((run, i) => {
          const view = toRunView(run).kind;
          if (view === "end") expect(lines[i]).toContain("Run ended");
          if (view === "pr") expect(lines[i]).toMatch(/pull request$|failed/);
          if (view === "other") {
            expect(lines[i]).toBe("unrecognized run record");
            expect(lines[i]).not.toContain("unknown request");
          }
        });
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("keeps the pull request rule for pull request records", () => {
    fc.assert(
      fc.property(prArb, failedArb, (pr, bad) => {
        const [a, b] = render([pr, bad]);
        expect(a).toContain(pr.request);
        expect(a).toContain("pull request");
        expect(a).not.toContain("failed");
        expect(b).toContain(`failed: ${bad.failureKind}`);
      }),
      { numRuns: 100 },
    );
  });

  it("renders one fix-end record with status ok without failed or unknown request", () => {
    const [line] = render([
      { at: "2026-01-05T12:40:10Z", key: "detroit", kind: "fix-end", status: "ok", startedAt: "2026-01-05T12:00:00Z" },
    ]);
    expect(line).toBe("Run ended detroit, fix-end, 2026-01-05 12:40");
  });
});
