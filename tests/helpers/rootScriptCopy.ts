// Test support for the two root scripts. Each script sets its target roots once at the top and
// sets PATH before its first command, so a test cannot reach a root path by swapping a tool.
// The test runs a copy in which each of those lines points at a temporary folder or at the fakes.
import { chmodSync, readFileSync, writeFileSync } from "node:fs";

export type RootVariables = Record<string, string>;

const SAFE_VALUE = /^[A-Za-z0-9_./-]+$/;

// A line counts only when it starts with the name and an equals sign, as the scripts write them.
// Any count other than one fails the test, which also proves that each root is set once.
export function rewriteRootScript(text: string, variables: RootVariables, fakeBin: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const wanted: RootVariables = { ...variables, PATH: fakeBin };
  for (const [name, value] of Object.entries(wanted)) {
    if (!SAFE_VALUE.test(value)) throw new Error(`value for ${name} holds a character the copy does not quote`);
    const at = lines.flatMap((line, index) => (line.startsWith(`${name}=`) ? [index] : []));
    if (at.length !== 1) throw new Error(`line ${name}= found ${at.length} times, expected 1`);
    lines[at[0]] = `${name}=${value}`;
  }
  return lines.join("\n");
}

export function writeRootScriptCopy(source: string, destination: string, variables: RootVariables, fakeBin: string): void {
  writeFileSync(destination, rewriteRootScript(readFileSync(source, "utf8"), variables, fakeBin));
  chmodSync(destination, 0o755);
}
