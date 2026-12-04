// Shared document rules for the README tests (Requirements 48 and 54). Each function returns the
// offending lines or sentences, so an empty list means the text passes. Node built-ins only.

export const UBUNTU_FORM = "sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin ";

const OPT = "/opt/aavi-watch-src";
const ROOT_INSTALL_FOLDERS = ["/usr/local/sbin", "/opt/aavi-census", "/opt/aavi-bot"];
const UNCLOSED = "unclosed fence";
const DATA_INFO = new Set(["json", "yaml", "toml"]);
const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+/;
const PROSE_NAMES = ["config.json", "proof-sealed", "proof-home", "proof-open", "aavi-watch-tools"];

// A Home_Path: /home/ubuntu, ~ubuntu, ~/, $HOME or ${HOME}. The lookbehind keeps "~/" from matching
// inside a word or a longer path.
const HOME_SRC = String.raw`/home/ubuntu|~ubuntu|(?<![\w./~])~/|\$\{HOME\}|\$HOME\b`;
const HOME_PATH = new RegExp(HOME_SRC);
const HOME_REDIRECT = new RegExp(String.raw`(?:\d*>>?|<)\s*["']?(?:${HOME_SRC})`);
const HOME_SUBSTITUTION = new RegExp(String.raw`\$\([^)]*(?:${HOME_SRC})[^)]*\)|\x60[^\x60]*(?:${HOME_SRC})[^\x60]*\x60`);
const SHELL_KEYWORDS = new Set(["do", "then", "else", "elif", "if", "while", "until", "done", "fi", "!", "{", "}", "(", ")"]);

interface Line {
  readonly text: string;
  readonly info: string | null; // null outside a fenced block, else the info string of its block
  readonly block: number; // 0 outside a fenced block
}

interface Scanned {
  readonly lines: Line[];
  readonly unclosed: boolean;
}

// A line that ends in a backslash is joined with the next one, so the check sees one command and a
// hit is reported as the joined text. A fence line is never joined.
function joinContinuations(rawLines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    let text = rawLines[i];
    while (/\\\s*$/.test(text) && i + 1 < rawLines.length && !FENCE_LINE.test(rawLines[i + 1])) {
      i += 1;
      text = `${text.replace(/\\\s*$/, "").trimEnd()} ${rawLines[i].trim()}`;
    }
    out.push(text);
  }
  return out;
}

const FENCE_LINE = /^\s*(`{3,}|~{3,})/;

function scan(markdown: string): Scanned {
  const out: Line[] = [];
  let open: { readonly mark: string; readonly info: string } | null = null;
  let block = 0;
  for (const text of joinContinuations(markdown.split("\n"))) {
    const fence = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/.exec(text);
    if (fence && open === null) {
      open = { mark: fence[1], info: fence[2].toLowerCase() };
      block += 1;
      continue;
    }
    if (fence && open !== null && fence[1][0] === open.mark[0] && fence[1].length >= open.mark.length) {
      if (/^\s*(`{3,}|~{3,})\s*$/.test(text)) {
        open = null;
        continue;
      }
    }
    out.push({ text, info: open === null ? null : open.info, block: open === null ? 0 : block });
  }
  return { lines: out, unclosed: open !== null };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

const FORM_COMMAND = new RegExp(`${escapeRegExp(UBUNTU_FORM.trimEnd())}(?:(?!&&|\\|\\||;|\\|).)*`, "g");

function withoutUbuntuForm(text: string): string {
  return text.replace(FORM_COMMAND, "");
}

// Every fenced block is shell unless it holds data.
function isShell(line: Line): boolean {
  return line.info !== null && !DATA_INFO.has(line.info);
}

function splitParts(line: string): string[] {
  return line.split(/&&|\|\||;|\|/).map((p) => p.trim());
}

// What is left of a part once Ubuntu_Form commands and bare shell keywords are gone.
function leftover(part: string): string {
  return withoutUbuntuForm(part)
    .split(/\s+/)
    .filter((w) => w !== "" && !SHELL_KEYWORDS.has(w))
    .join(" ");
}

function bareCd(part: string): string | null {
  const m = /^(?:(?:do|then|else)\s+)?cd\s+(\S+)\s*$/.exec(part);
  return m ? m[1].replace(/^["']|["']$/g, "") : null;
}

function sentences(lines: Line[]): string[] {
  const paragraphs: string[] = [];
  let open = false;
  for (const { text, info } of lines) {
    if (info !== null) {
      open = false;
      continue;
    }
    if (text.trim() === "") {
      open = false;
    } else if (LIST_MARKER.test(text)) {
      paragraphs.push(text.replace(LIST_MARKER, "").trim());
      open = true;
    } else if (open) {
      paragraphs[paragraphs.length - 1] += ` ${text.trim()}`;
    } else {
      paragraphs.push(text.trim());
      open = true;
    }
  }
  return paragraphs.flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z`])/));
}

function codeSpans(sentence: string): string[] {
  return [...sentence.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim());
}

function unique(list: string[]): string[] {
  return [...new Set(list)];
}

// A span is a command when its first word is a plain word: not a path, not a NAME=value assignment.
function isCommandSpan(span: string): boolean {
  return /^[A-Za-z][\w.+-]*$/.test(span.split(/\s+/)[0]) && !/^[A-Za-z_]\w*=/.test(span);
}

function spanIsHomeCommand(span: string): boolean {
  if (!HOME_PATH.test(span) || !isCommandSpan(span)) return false;
  if (span.startsWith(UBUNTU_FORM.trimEnd())) return false;
  return bareCd(span) === null;
}

export function rootCommandsOnHome(markdown: string): string[] {
  const { lines, unclosed } = scan(markdown);
  const found: string[] = [];

  let cdHomeInBlock = 0;
  for (const line of lines) {
    if (!isShell(line)) continue;
    const t = line.text.trim();
    if (t === "" || t.startsWith("#")) continue;
    if (HOME_REDIRECT.test(t) || HOME_SUBSTITUTION.test(t)) {
      found.push(line.text);
      continue;
    }
    for (const part of splitParts(t)) {
      if (part === "" || part.startsWith("#")) continue;
      const cd = bareCd(part);
      if (cd !== null) {
        if (HOME_PATH.test(cd)) cdHomeInBlock = line.block;
        continue;
      }
      if (HOME_PATH.test(withoutUbuntuForm(part)) || (cdHomeInBlock === line.block && leftover(part) !== "")) {
        found.push(line.text);
        break;
      }
    }
  }

  for (const line of lines) {
    if (/\bchown\b/.test(line.text) && HOME_PATH.test(line.text)) found.push(line.text);
  }

  for (const s of sentences(lines)) {
    if (codeSpans(s).some(spanIsHomeCommand)) found.push(s);
    if (!/\bas root\b/i.test(s)) continue;
    const rest = s
      .replace(new RegExp(String.raw`cd\s+(?:${HOME_SRC})\S*`, "g"), "")
      .replace(/HOME=\/home\/ubuntu/g, "");
    if (HOME_PATH.test(rest) || PROSE_NAMES.some((n) => rest.includes(n))) found.push(s);
  }
  if (unclosed) found.push(UNCLOSED);
  return unique(found);
}

// "as", an optional "the", "ubuntu" with or without backticks, an optional "user". No window and no list of
// verbs. "runs as" and "running as" describe who runs a thing and are allowed.
const AS_UBUNTU = /\bas\s+(?:the\s+)?`?ubuntu\b`?(?:\s+user\b)?/gi;

export function runAsUbuntu(text: string): string[] {
  return joinContinuations(text.split("\n")).filter((line) =>
    [...line.matchAll(AS_UBUNTU)].some((m) => {
      const before = /(\w+)\s*$/.exec(line.slice(0, m.index))?.[1].toLowerCase();
      return before !== "runs" && before !== "running";
    }),
  );
}

const SH_TOKEN = /(?<=^|[\s"'=(])([^\s"'`()]*\.sh)(?=$|[\s"'`;|&)])/g;

function runIsAllowed(path: string, lastCd: string | null): boolean {
  if (HOME_PATH.test(path)) return false;
  if (path.startsWith("/")) {
    return [OPT, ...ROOT_INSTALL_FOLDERS].some((root) => path.startsWith(`${root}/`));
  }
  return lastCd === OPT;
}

export function rootScriptRunsOutsideOpt(markdown: string): string[] {
  const { lines, unclosed } = scan(markdown);
  const found: string[] = [];
  let lastCd: string | null = null;
  for (const line of lines) {
    if (!isShell(line)) continue;
    const t = line.text.trim();
    if (t === "" || t.startsWith("#")) continue;
    for (const part of splitParts(t)) {
      const cd = bareCd(part);
      if (cd !== null) {
        lastCd = cd.replace(/\/+$/, "");
        continue;
      }
      const rest = withoutUbuntuForm(part);
      for (const m of rest.matchAll(SH_TOKEN)) {
        if (!runIsAllowed(m[1], lastCd)) found.push(line.text);
      }
    }
  }
  for (const s of sentences(lines)) {
    const outside = withoutUbuntuForm(
      codeSpans(s).reduce((acc, span) => (span.startsWith(UBUNTU_FORM.trimEnd()) ? acc.replace(`\`${span}\``, "") : acc), s),
    );
    if (/\brun\b/i.test(outside) && /\.sh\b/.test(outside) && !s.includes(OPT)) found.push(s);
  }
  if (unclosed) found.push(UNCLOSED);
  return unique(found);
}

const HOME_WRITABLE =
  /(home folder that the Sandbox can write|files that the Sandbox can write|Sandbox can write (ubuntu's )?home)/i;

export function homeWritableWording(text: string): string[] {
  return joinContinuations(text.split("\n")).filter((l) => HOME_WRITABLE.test(l));
}
