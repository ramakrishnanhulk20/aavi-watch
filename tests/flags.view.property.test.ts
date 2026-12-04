// The page's React and SDK modules are supplied by Crew at load time and are not installed here.
// This test bundles the real ui/src/FlagList.tsx and swaps those two modules for plain-object
// stand-ins, then walks the resulting element tree.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { flagNamesChange } from "../src/flags.js";
import { PROCESS_TEST_TIMEOUT } from './helpers/timeout.js';

interface Host {
  tag: string;
  props: Record<string, unknown>;
  children: Array<Host | string>;
}

type FlagListFn = (props: {
  flags: Record<string, unknown>;
  nameOf: (id: string) => string;
  busyId: string | null;
  onClear: (id: string) => void;
}) => unknown;

const JSX_RUNTIME = `
export const Fragment = Symbol('fragment');
export function jsx(type, props, key) { return { type, props, key }; }
export const jsxs = jsx;
`;

const SDK_UI = `
export const Card = (p) => ({ type: 'div', props: { children: p.children } });
export const CardTitle = (p) => ({ type: 'h3', props: { children: p.children } });
export const EmptyState = (p) => ({ type: 'p', props: { children: [p.title, p.description] } });
export const Btn = (p) => ({ type: 'button', props: { onClick: p.onClick, disabled: p.disabled, children: p.children } });
`;

let FlagList: FlagListFn;
let tmp: string;
const FRAGMENT_NAME = "Symbol(fragment)";

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "flags-view-"));
  const result = await build({
    entryPoints: ["ui/src/FlagList.tsx"],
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
  const file = join(tmp, "FlagList.mjs");
  writeFileSync(file, result.outputFiles[0]!.text);
  const mod = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as { FlagList: FlagListFn };
  FlagList = mod.FlagList;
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

const part = (n: Host, name: string): Host[] => all(n, (h) => h.props["data-part"] === name);
const entries = (root: Host): Host[] => all(root, (h) => h.tag === "li" && h.props["data-kind"] !== undefined);

const nameOf = (id: string): string => `name:${id}`;
const keyOfEntry = (li: Host): string => text(part(li, "source")[0]!).slice("name:".length);

function render(flags: Record<string, unknown>, onClear: (id: string) => void = () => {}): Host {
  const out = expand({ type: FlagList, props: { flags, nameOf, busyId: null, onClear } });
  return out[0] as Host;
}

const NO_EARLIER_DAY = "earlier day not recorded";
const NO_DETAIL = "fields changed, no detail recorded";

// Independent statement of the two valid shapes, used as the oracle for "unrecognized".
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNames = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");
const isNum = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);
function isRecognized(v: unknown): boolean {
  if (!isObj(v)) return false;
  if (v.kind === undefined) {
    return (
      typeof v.since === "string" &&
      isNames(v.added) &&
      isNames(v.removed) &&
      isNames(v.changedTypes) &&
      (v.changedCodes === undefined || isNames(v.changedCodes))
    );
  }
  if (v.kind !== "count-drop") return false;
  if (Array.isArray(v.drops)) {
    return v.drops.every(
      (d) =>
        isObj(d) &&
        (d.count === "lead" || d.count === "unknown") &&
        isNum(d.before) &&
        isNum(d.after) &&
        typeof d.beforeDay === "string" &&
        typeof d.afterDay === "string",
    );
  }
  return (
    typeof v.since === "string" &&
    ["lead", "unknown"].every((c) => isObj(v[c]) && isNum((v[c] as Record<string, unknown>).previous) && isNum((v[c] as Record<string, unknown>).current))
  );
}

const keyArb = fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/);
const dayArb = fc.date({ min: new Date("2020-01-01"), max: new Date("2030-01-01"), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10));
const namesArb = fc.array(fc.string({ maxLength: 12 }), { maxLength: 4 });

const fieldArb = fc.record({
  since: dayArb.map((d) => `${d}T04:00:00.000Z`),
  added: namesArb,
  removed: namesArb,
  changedTypes: namesArb,
  changedCodes: fc.option(namesArb, { nil: undefined }),
});

const dropEntryArb = fc.record({
  count: fc.constantFrom("lead" as const, "unknown" as const),
  before: fc.integer({ min: 0, max: 100000 }),
  after: fc.integer({ min: 0, max: 100000 }),
  beforeDay: dayArb,
  afterDay: dayArb,
});
const dropArb = fc.record({
  kind: fc.constant("count-drop" as const),
  since: dayArb.map((d) => `${d}T04:00:00.000Z`),
  drops: fc.array(dropEntryArb, { maxLength: 4 }),
});

const anyJson = fc.jsonValue();
const mixedFlagsArb = fc.dictionary(keyArb, fc.oneof(fieldArb, dropArb, anyJson, anyJson), { maxKeys: 8 });

describe("FlagList rendering", () => {
  // Feature: crew-fixes-2, Property 23: FlagList never throws and shows unrecognized shapes safely
  // **Validates: Requirements 7.3, 7.4**
  it("never throws, and shows `unrecognized flag` exactly for the other shapes", () => {
    fc.assert(
      fc.property(mixedFlagsArb, (flags) => {
        const root = render(flags);
        const lis = entries(root);
        const keys = Object.keys(flags);
        expect(lis.map(keyOfEntry)).toEqual(keys);
        keys.forEach((k, i) => {
          const li = lis[i]!;
          const shown = text(li).includes("unrecognized flag");
          expect(shown).toBe(!isRecognized(flags[k]));
          const rec = flags[k] as Record<string, unknown>;
          expect(li.props["data-kind"]).toBe(shown ? "unrecognized" : rec.kind === "count-drop" ? "drop" : "field");
        });
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("renders without throwing for null, a string, an array and wrongly typed fields", () => {
    const flags = { a: null, b: "text", c: [1, 2], d: { since: 5, added: "x" }, e: { kind: "count-drop", drops: [null] } };
    const lis = entries(render(flags));
    expect(lis).toHaveLength(5);
    for (const li of lis) expect(text(li)).toContain("unrecognized flag");
  });

  // Feature: crew-fixes-2, Property 24: Flag rendering shows exactly the record's own data
  // **Validates: Requirements 7.1, 7.2**
  it("a field flag shows a labeled section only for each non-empty list, with exactly those names", () => {
    fc.assert(
      fc.property(keyArb, fieldArb, (key, record) => {
        const [li] = entries(render({ [key]: record }));
        expect(text(part(li!, "source")[0]!)).toBe(nameOf(key));
        expect(text(part(li!, "since")[0]!)).toBe(`since ${record.since.slice(0, 10)}`);
        const expected = [
          ["Added", record.added],
          ["Removed", record.removed],
          ["Type changed", record.changedTypes],
          ["Codes changed", record.changedCodes ?? []],
        ].filter(([, names]) => (names as string[]).length > 0) as Array<[string, string[]]>;
        const sections = all(li!, (h) => h.tag === "section");
        expect(sections.map((s) => s.props["data-label"])).toEqual(expected.map(([label]) => label));
        sections.forEach((s, i) => {
          expect(text(all(s, (h) => h.tag === "h4")[0]!)).toBe(expected[i]![0]);
          expect(part(s, "name").map(text)).toEqual(expected[i]![1]);
        });
      }),
      { numRuns: 150 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("a count-drop flag shows the source, each count name, both values and both days", () => {
    fc.assert(
      fc.property(keyArb, dropArb, (key, record) => {
        const [li] = entries(render({ [key]: record }));
        expect(text(part(li!, "source")[0]!)).toBe(nameOf(key));
        const rows = part(li!, "drop");
        expect(rows).toHaveLength(record.drops.length);
        rows.forEach((row, i) => {
          const d = record.drops[i]!;
          expect(text(part(row, "count")[0]!)).toBe(d.count);
          expect(text(part(row, "before")[0]!)).toBe(String(d.before));
          expect(text(part(row, "after")[0]!)).toBe(String(d.after));
          expect(text(part(row, "beforeDay")[0]!)).toBe(d.beforeDay);
          expect(text(part(row, "afterDay")[0]!)).toBe(d.afterDay);
        });
      }),
      { numRuns: 150 },
    );
  }, PROCESS_TEST_TIMEOUT);

  // Feature: crew-fixes-2, Property 25: Clear always calls onClear with the shown key
  // **Validates: Requirements 7.5**
  it("Clear calls onClear with the shown key for field, drop and unrecognized entries", () => {
    fc.assert(
      fc.property(mixedFlagsArb, (flags) => {
        const calls: string[] = [];
        const lis = entries(render(flags, (id) => calls.push(id)));
        for (const li of lis) {
          const before = calls.length;
          const buttons = all(li, (h) => h.tag === "button");
          expect(buttons).toHaveLength(1);
          (buttons[0]!.props.onClick as () => void)();
          expect(calls.slice(before)).toEqual([keyOfEntry(li)]);
        }
        expect(calls).toEqual(Object.keys(flags));
      }),
      { numRuns: 150 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("example: a field change flag", () => {
    const root = render({
      "city-a": { since: "2025-06-01T04:00:00.000Z", added: ["pipe_mat"], removed: [], changedTypes: ["diam"], changedCodes: ["lead_code"] },
    });
    const [li] = entries(root);
    expect(li!.props["data-kind"]).toBe("field");
    expect(all(li!, (h) => h.tag === "section").map((s) => s.props["data-label"])).toEqual(["Added", "Type changed", "Codes changed"]);
    expect(text(li!)).toContain("pipe_mat");
    expect(text(li!)).toContain("since 2025-06-01");
  });

  // Feature: crew-fixes-2, Property 45: the view marks a change by the same rule as flagNamesChange
  // **Validates: Requirements 20.4**
  it("marks a field view as naming a change exactly when flagNamesChange is true", () => {
    const withHashes = fc.record({
      since: dayArb.map((d) => `${d}T04:00:00.000Z`),
      oldHash: fc.constantFrom("a", "b"),
      newHash: fc.constantFrom("a", "b"),
      added: namesArb,
      removed: namesArb,
      changedTypes: namesArb,
      changedCodes: fc.option(namesArb, { nil: undefined }),
    });
    fc.assert(
      fc.property(keyArb, withHashes, (key, record) => {
        const [li] = entries(render({ [key]: record }));
        const names = flagNamesChange(record);
        expect(li!.props["data-names-change"]).toBe(names ? "true" : "false");
        const empty = all(li!, (h) => h.tag === "section").length === 0;
        expect(text(li!).includes(NO_DETAIL)).toBe(names && empty);
      }),
      { numRuns: 200 },
    );
  }, PROCESS_TEST_TIMEOUT);

  it("example: a 0.5.0 flag with different hashes and empty lists shows that no detail was recorded", () => {
    const [li] = entries(
      render({ alpha: { since: "2025-03-01T00:00:00Z", oldHash: "a", newHash: "b", added: [], removed: [], changedTypes: [] } }),
    );
    expect(li!.props["data-kind"]).toBe("field");
    expect(li!.props["data-names-change"]).toBe("true");
    expect(text(li!)).toContain(NO_DETAIL);
  });

  it("example: a count drop flag", () => {
    const root = render({
      "city-b": {
        kind: "count-drop",
        since: "2025-06-10T04:00:00.000Z",
        drops: [{ count: "unknown", before: 900, after: 400, beforeDay: "2025-06-02", afterDay: "2025-06-09" }],
      },
    });
    const [li] = entries(root);
    expect(li!.props["data-kind"]).toBe("drop");
    expect(text(part(li!, "drop")[0]!)).toBe("unknown fell from 900 on 2025-06-02 to 400 on 2025-06-09");
  });

  it("example: an old-shape count drop has no earlier day and still renders", () => {
    const root = render({
      "city-c": { kind: "count-drop", since: "2025-06-10T04:00:00.000Z", lead: { previous: 50, current: 20 }, unknown: { previous: 5, current: 5 } },
    });
    const [li] = entries(root);
    const rows = part(li!, "drop");
    expect(rows).toHaveLength(1);
    expect(text(part(rows[0]!, "beforeDay")[0]!)).toBe(NO_EARLIER_DAY);
    expect(text(part(rows[0]!, "afterDay")[0]!)).toBe("2025-06-10");
  });

  it("example: a malformed record shows `unrecognized flag` and the others still render", () => {
    const root = render({
      good: { since: "2025-06-01T00:00:00.000Z", added: ["x"], removed: [], changedTypes: [] },
      bad: { since: 12, added: null },
      also: { kind: "count-drop", since: "2025-06-10T04:00:00.000Z", drops: [] },
    });
    const lis = entries(root);
    expect(lis.map((l) => l.props["data-kind"])).toEqual(["field", "unrecognized", "drop"]);
    expect(text(lis[1]!)).toContain("unrecognized flag");
    expect(text(lis[0]!)).not.toContain("unrecognized flag");
  });
});
