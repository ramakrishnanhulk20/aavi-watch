// Fix L: every test in a file that starts a process sets its own 30,000 ms timeout.
// Parses each file under tests/ with the typescript package and checks the test and describe calls.
// A timeout passed to spawnSync is not a test timeout and does not count.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CallExpression, ImportDeclaration, NamedImports, NamespaceImport, Node, SourceFile } from "typescript/unstable/ast";
import { SyntaxKind } from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";

const ROOT = resolve(import.meta.dirname, "..");
const TESTS = resolve(ROOT, "tests");
const PROCESS_FUNCTIONS = new Set(["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]);
const CHILD_PROCESS = new Set(["node:child_process", "child_process"]);
const GROUPS = new Set(["describe"]);
const TESTS_FNS = new Set(["test", "it"]);
const SKIPPED_MODIFIERS = new Set(["todo"]);

interface Scanned {
  file: string;
  startsProcess: boolean;
  violations: string[];
}

const api = new API({ cwd: ROOT });
let scanned: Scanned[] = [];
let propertyViolations: string[] = [];
let fixtureDir = "";
const fixtureResults: Record<string, string[]> = {};

const FIXTURES: Record<string, string> = {
  bad: `import fc from "fast-check";
import { it } from "vitest";
it("slow property", () => {
  fc.assert(fc.property(fc.integer(), () => true), { numRuns: 200 });
});`,
  badConst: `import fc from "fast-check";
import { it } from "vitest";
const RUNS = { numRuns: 150 };
it("slow property by const", () => {
  fc.assert(fc.property(fc.integer(), () => true), RUNS);
});`,
  unreadable: `import fc from "fast-check";
import { it } from "vitest";
declare function runs(): number;
it("unreadable runs", () => {
  fc.assert(fc.property(fc.integer(), () => true), { numRuns: runs() });
});`,
  good: `import fc from "fast-check";
import { describe, it } from "vitest";
import { PROCESS_TEST_TIMEOUT } from "./helpers/timeout.js";
it("explicit constant", () => {
  fc.assert(fc.property(fc.integer(), () => true), { numRuns: 200 });
}, PROCESS_TEST_TIMEOUT);
it("explicit number", () => {
  fc.assert(fc.property(fc.integer(), () => true), { numRuns: 200 });
}, 120_000);
describe("covered", () => {
  it("inside a describe with a timeout", () => {
    fc.assert(fc.property(fc.integer(), () => true), { numRuns: 200 });
  });
}, PROCESS_TEST_TIMEOUT);
it("at the limit", () => {
  fc.assert(fc.property(fc.integer(), () => true), { numRuns: 100 });
});`,
};

const rel = (file: string) => relative(ROOT, file).split(sep).join("/");
const strip = (spec: string) => spec.replace(/\.(js|ts)$/, "");

function rootOf(node: Node): { name: string; modifier: string | null } | null {
  let current: Node = node;
  let modifier: string | null = null;
  for (;;) {
    if (current.kind === SyntaxKind.CallExpression) {
      current = (current as CallExpression).expression;
    } else if (current.kind === SyntaxKind.PropertyAccessExpression) {
      const access = current as unknown as { expression: Node; name: { text: string } };
      modifier = access.name.text;
      current = access.expression;
    } else if (current.kind === SyntaxKind.Identifier) {
      return { name: (current as unknown as { text: string }).text, modifier };
    } else {
      return null;
    }
  }
}

function hasTimeout(call: CallExpression): boolean {
  return call.arguments.some((arg, i) => {
    if (i === 0) return false;
    if (arg.kind === SyntaxKind.Identifier) return (arg as unknown as { text: string }).text === "PROCESS_TEST_TIMEOUT";
    if (arg.kind === SyntaxKind.NumericLiteral) {
      return Number((arg as unknown as { text: string }).text.replace(/_/g, "")) === PROCESS_TEST_TIMEOUT;
    }
    return false;
  });
}

function titleOf(call: CallExpression): string {
  const first = call.arguments[0] as unknown as { kind: SyntaxKind; text?: string; head?: { text: string } } | undefined;
  if (first === undefined) return "<no title>";
  if (first.text !== undefined) return first.text;
  if (first.head !== undefined) return `${first.head.text}...`;
  return "<dynamic title>";
}

function importsOf(sf: SourceFile): ImportDeclaration[] {
  return sf.statements.filter((s) => s.kind === SyntaxKind.ImportDeclaration) as unknown as ImportDeclaration[];
}

function scan(sf: SourceFile, file: string, spawnerFiles: Set<string>): Scanned {
  const processNames = new Set<string>();
  const namespaces = new Set<string>();
  let importsSpawner = false;
  for (const decl of importsOf(sf)) {
    const spec = (decl.moduleSpecifier as unknown as { text: string }).text;
    if (spec.startsWith(".") && spawnerFiles.has(resolve(dirname(file), strip(spec)))) importsSpawner = true;
    if (!CHILD_PROCESS.has(spec)) continue;
    const bindings = decl.importClause?.namedBindings;
    if (bindings === undefined) continue;
    if (bindings.kind === SyntaxKind.NamespaceImport) {
      namespaces.add((bindings as NamespaceImport).name.text);
    } else {
      for (const el of (bindings as NamedImports).elements) {
        const original = (el.propertyName ?? el.name) as unknown as { text: string };
        if (PROCESS_FUNCTIONS.has(original.text)) processNames.add(el.name.text);
      }
    }
  }

  let calls = importsSpawner;
  const found: CallExpression[] = [];
  const visit = (node: Node, covered: boolean) => {
    let childCovered = covered;
    if (node.kind === SyntaxKind.CallExpression) {
      const call = node as CallExpression;
      const callee = call.expression as unknown as { kind: SyntaxKind; text?: string; expression?: Node; name?: { text: string } };
      if (callee.kind === SyntaxKind.Identifier && processNames.has(callee.text ?? "")) calls = true;
      if (
        callee.kind === SyntaxKind.PropertyAccessExpression &&
        callee.expression?.kind === SyntaxKind.Identifier &&
        namespaces.has((callee.expression as unknown as { text: string }).text) &&
        PROCESS_FUNCTIONS.has(callee.name?.text ?? "")
      ) {
        calls = true;
      }
      const root = rootOf(call.expression);
      if (root !== null && call.arguments.length > 0 && !SKIPPED_MODIFIERS.has(root.modifier ?? "")) {
        if (GROUPS.has(root.name)) {
          if (hasTimeout(call)) childCovered = true;
        } else if (TESTS_FNS.has(root.name)) {
          if (!covered && !hasTimeout(call)) found.push(call);
        }
      }
    }
    node.forEachChild((child) => visit(child, childCovered));
  };
  visit(sf, false);

  return {
    file,
    startsProcess: calls,
    violations: calls ? found.map((c) => `${rel(file)}: ${titleOf(c)}`) : [],
  };
}

const RUNS_LIMIT = 100;

type Named = Node & { name?: { text?: string }; initializer?: Node; expression?: Node };

function constInitializers(sf: SourceFile): Map<string, Node> {
  const map = new Map<string, Node>();
  const walk = (node: Node) => {
    if (node.kind === SyntaxKind.VariableDeclaration) {
      const decl = node as Named;
      if (decl.name?.text !== undefined && decl.initializer !== undefined) map.set(decl.name.text, decl.initializer);
    }
    node.forEachChild(walk);
  };
  walk(sf);
  return map;
}

function hasAnyTimeout(call: CallExpression): boolean {
  return call.arguments.some((arg, i) => {
    if (i === 0) return false;
    if (arg.kind === SyntaxKind.NumericLiteral) return true;
    if (arg.kind === SyntaxKind.Identifier) return (arg as unknown as { text: string }).text === "PROCESS_TEST_TIMEOUT";
    if (arg.kind === SyntaxKind.ObjectLiteralExpression) {
      return (arg as unknown as { properties: Named[] }).properties.some((p) => p.name?.text === "timeout");
    }
    return false;
  });
}

// Returns the number of runs an options argument asks for, 100 (the fast-check default) when it names none,
// or null when the value cannot be read as a number. A writer then uses a literal.
function runsOf(options: Node | undefined, consts: Map<string, Node>, depth = 0): number | null {
  if (options === undefined) return RUNS_LIMIT;
  if (depth > 4) return null;
  if (options.kind === SyntaxKind.Identifier) {
    const target = consts.get((options as unknown as { text: string }).text);
    return target === undefined ? null : runsOf(target, consts, depth + 1);
  }
  if (options.kind !== SyntaxKind.ObjectLiteralExpression) return null;
  let runs = RUNS_LIMIT;
  for (const prop of (options as unknown as { properties: Named[] }).properties) {
    if (prop.kind === SyntaxKind.SpreadAssignment) {
      const spread = runsOf(prop.expression, consts, depth + 1);
      if (spread === null) return null;
      runs = spread;
    } else if (prop.name?.text === "numRuns") {
      let value: Node | undefined = prop.kind === SyntaxKind.ShorthandPropertyAssignment ? prop.name as Node : prop.initializer;
      if (value !== undefined && value.kind === SyntaxKind.Identifier) value = consts.get((value as unknown as { text: string }).text);
      if (value === undefined || value.kind !== SyntaxKind.NumericLiteral) return null;
      runs = Number((value as unknown as { text: string }).text.replace(/_/g, ""));
    }
  }
  return runs;
}

function isFcAssert(call: CallExpression): boolean {
  const callee = call.expression as unknown as { kind: SyntaxKind; name?: { text: string }; expression?: { kind: SyntaxKind; text?: string } };
  return (
    callee.kind === SyntaxKind.PropertyAccessExpression &&
    callee.name?.text === "assert" &&
    callee.expression?.kind === SyntaxKind.Identifier &&
    callee.expression.text === "fc"
  );
}

// Finds every property test whose numRuns is over 100 (or unreadable) and that has no explicit timeout.
function scanPropertyTimeouts(sf: SourceFile, file: string): string[] {
  const consts = constInitializers(sf);
  const out: string[] = [];
  const visit = (node: Node, covered: boolean) => {
    let childCovered = covered;
    if (node.kind === SyntaxKind.CallExpression) {
      const call = node as CallExpression;
      const root = rootOf(call.expression);
      if (root !== null && call.arguments.length > 0 && !SKIPPED_MODIFIERS.has(root.modifier ?? "")) {
        if (GROUPS.has(root.name)) {
          if (hasAnyTimeout(call)) childCovered = true;
        } else if (TESTS_FNS.has(root.name)) {
          const runs: Array<number | null> = [];
          if (root.modifier === "prop" && call.expression.kind === SyntaxKind.CallExpression) {
            runs.push(runsOf((call.expression as CallExpression).arguments[1], consts));
          }
          const find = (n: Node) => {
            if (n.kind === SyntaxKind.CallExpression && isFcAssert(n as CallExpression)) {
              runs.push(runsOf((n as CallExpression).arguments[1], consts));
            }
            n.forEachChild(find);
          };
          call.arguments.forEach((arg) => find(arg));
          const over = runs.some((r) => r === null || r > RUNS_LIMIT);
          if (over && !covered && !hasAnyTimeout(call)) out.push(`${file}: ${titleOf(call)}`);
          return;
        }
      }
    }
    node.forEachChild((child) => visit(child, childCovered));
  };
  visit(sf, false);
  return out;
}

beforeAll(() => {
  const snapshot = api.updateSnapshot({ openProject: resolve(ROOT, "tsconfig.json") });
  const project = snapshot.getProjects()[0];
  if (project === undefined) throw new Error("tsconfig.json opened no project");
  const files = project.program
    .getSourceFileNames()
    .map((f) => resolve(f))
    .filter((f) => f.startsWith(TESTS + sep) && f.endsWith(".ts"));
  const parsed = new Map<string, SourceFile>();
  for (const f of files) {
    const sf = project.program.getSourceFile(f);
    if (sf !== undefined) parsed.set(f, sf);
  }
  const first = [...parsed].map(([f, sf]) => scan(sf, f, new Set()));
  const spawners = new Set(first.filter((s) => s.startsProcess).map((s) => strip(s.file)));
  scanned = [...parsed].map(([f, sf]) => scan(sf, f, spawners));
  propertyViolations = [...parsed].flatMap(([f, sf]) => scanPropertyTimeouts(sf, rel(f)));

  // The fixtures are parsed from a temporary project outside the repository.
  fixtureDir = mkdtempSync(join(tmpdir(), "aavi-timeout-scan-"));
  for (const [name, source] of Object.entries(FIXTURES)) writeFileSync(join(fixtureDir, `${name}.ts`), source);
  const config = join(fixtureDir, "tsconfig.json");
  writeFileSync(
    config,
    JSON.stringify({ compilerOptions: { strict: true, skipLibCheck: true }, files: Object.keys(FIXTURES).map((n) => `${n}.ts`) }),
  );
  const fixtureProject = api.updateSnapshot({ openProject: config }).getProject(config);
  if (fixtureProject === undefined) throw new Error("fixture project did not open");
  for (const name of Object.keys(FIXTURES)) {
    const sf = fixtureProject.program.getSourceFile(join(fixtureDir, `${name}.ts`));
    if (sf === undefined) throw new Error(`fixture ${name} did not parse`);
    fixtureResults[name] = scanPropertyTimeouts(sf, name);
  }
}, PROCESS_TEST_TIMEOUT);

afterAll(() => {
  api.close();
  if (fixtureDir !== "") rmSync(fixtureDir, { recursive: true, force: true });
});

describe("process tests carry their own timeout", () => {
  it("scans the test files and finds the files that start a process", () => {
    const found = scanned.filter((s) => s.startsProcess).map((s) => rel(s.file));
    for (const name of [
      "build.test.ts",
      "onboard.lock.test.ts",
      "onboard.safe.test.ts",
      "onboard.script.property.test.ts",
      "ops.install.test.ts",
      "ops.git-credential.property.test.ts",
      "push.files.test.ts",
      "push.ops.test.ts",
    ]) {
      expect(found).toContain(`tests/${name}`);
    }
    expect(found).not.toContain("tests/process-timeout.test.ts");
  });

  it("gives every test in those files a 30,000 ms timeout, on the test or on its describe", () => {
    const violations = scanned.flatMap((s) => s.violations);
    expect(violations).toEqual([]);
  });
});

describe("property tests over 100 runs carry an explicit timeout", () => {
  it("flags a bad source and passes a good one (scan fixtures)", () => {
    expect(fixtureResults.bad).toEqual(["bad: slow property"]);
    expect(fixtureResults.badConst).toEqual(["badConst: slow property by const"]);
    expect(fixtureResults.unreadable).toEqual(["unreadable: unreadable runs"]);
    expect(fixtureResults.good).toEqual([]);
  });

  it("finds no property test with numRuns over 100 and the default timeout", () => {
    expect(propertyViolations).toEqual([]);
  });
});
