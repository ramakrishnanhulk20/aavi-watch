// Covers the four Doc_Rules functions against fixtures written out as text (Requirements 48 and 54,
// Properties 58 and 64). Does not read any real README: the readme tests of tasks 16.14 to 16.16 and
// 16.20 to 16.22 do that.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  UBUNTU_FORM,
  homeWritableWording,
  rootCommandsOnHome,
  rootScriptRunsOutsideOpt,
  runAsUbuntu,
} from "./helpers/docRules.js";

const FENCE = "`".repeat(3);
const TILDE_FENCE = "~".repeat(3);

function block(info: string, ...lines: string[]): string {
  return `${FENCE}${info}\n${lines.join("\n")}\n${FENCE}`;
}

function toTilde(md: string): string {
  return md.split(FENCE).join(TILDE_FENCE);
}

const FORM = "sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin";

interface Flagged {
  readonly name: string;
  readonly md: string;
  readonly hit: string;
}
interface Allowed {
  readonly name: string;
  readonly md: string;
}

const CHOWN_SENTENCE =
  "Edit the file as root and then give it back to its owner with `chown ubuntu:ubuntu /home/ubuntu/.kiro/crew/config.json`.";
const PROOF_SENTENCE = "If `proof-sealed` exists, remove it as root and check the settings again.";
const ONBOARD_SENTENCE =
  "Work as root (`sudo -s`), run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`, then start the script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...`.";
const LEASE_SENTENCE =
  "Check that no Lease is held: `ls /home/ubuntu/.aavi-watch-state/agent.lease` should report that the file does not exist.";
const UNINSTALL_SENTENCE = "Run `ops/census-push/uninstall.sh` as root.";
const THEN_RUN_SENTENCE = "Then run `sh ops/census-push/install.sh`.";

const ROOT_FLAGGED: Flagged[] = [
  {
    name: "install into the home in a sh block",
    md: block("sh", "install -d -m 0755 -o ubuntu -g ubuntu /home/ubuntu/aavi-watch-tools"),
    hit: "install -d -m 0755 -o ubuntu -g ubuntu /home/ubuntu/aavi-watch-tools",
  },
  {
    name: "rm of proof-open",
    md: block("sh", "rm /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open"),
    hit: "rm /home/ubuntu/.kiro/crew/apps/aavi-watch/data/proof-open",
  },
  {
    name: "ls of proof-sealed",
    md: block("bash", "ls /home/ubuntu/.aavi-watch-state/proof-sealed"),
    hit: "ls /home/ubuntu/.aavi-watch-state/proof-sealed",
  },
  {
    name: "for loop that tests a home path as root",
    md: block("", "for i in $(seq 3); do test -e /home/ubuntu/x && break; done"),
    hit: "for i in $(seq 3); do test -e /home/ubuntu/x && break; done",
  },
  {
    name: "line after a cd into the home that is not an Ubuntu_Form command",
    md: block("shell", "cd /home/ubuntu/x", "rm y"),
    hit: "rm y",
  },
  { name: "chown sentence", md: CHOWN_SENTENCE, hit: "chown ubuntu:ubuntu /home/ubuntu/.kiro/crew/config.json" },
  { name: "proof-sealed as root sentence", md: PROOF_SENTENCE, hit: PROOF_SENTENCE },
  {
    name: "chown line inside a json block",
    md: block("json", "chown ubuntu:ubuntu /home/ubuntu/x"),
    hit: "chown ubuntu:ubuntu /home/ubuntu/x",
  },
  {
    name: "ls of the lease in a prose span, with no 'as root'",
    md: LEASE_SENTENCE,
    hit: LEASE_SENTENCE,
  },
  {
    name: "node of a tool under ~/",
    md: block("sh", "node ~/aavi-watch-tools/open-pr.mjs <branch>"),
    hit: "node ~/aavi-watch-tools/open-pr.mjs <branch>",
  },
  { name: "cat of $HOME", md: block("sh", "cat $HOME/x"), hit: "cat $HOME/x" },
  { name: "cat of ${HOME}", md: block("sh", "cat ${HOME}/x"), hit: "cat ${HOME}/x" },
  { name: "ls of ~ubuntu", md: block("sh", "ls ~ubuntu/x"), hit: "ls ~ubuntu/x" },
  {
    name: "redirect into the home on an Ubuntu_Form line",
    md: block("sh", `${FORM} /usr/bin/id > /home/ubuntu/f`),
    hit: `${FORM} /usr/bin/id > /home/ubuntu/f`,
  },
  {
    name: "append into $HOME on an Ubuntu_Form line",
    md: block("sh", `${FORM} /usr/bin/id >> $HOME/f`),
    hit: `${FORM} /usr/bin/id >> $HOME/f`,
  },
  {
    name: "stdin from the home on an Ubuntu_Form line",
    md: block("sh", `${FORM} /usr/bin/wc -l < /home/ubuntu/f`),
    hit: `${FORM} /usr/bin/wc -l < /home/ubuntu/f`,
  },
  {
    name: "stderr redirect into the home on an Ubuntu_Form line",
    md: block("sh", `${FORM} /usr/bin/id 2> ~/err`),
    hit: `${FORM} /usr/bin/id 2> ~/err`,
  },
  {
    name: "command substitution of a home path on an Ubuntu_Form line",
    md: block("sh", `${FORM} /bin/echo $(cat /home/ubuntu/x)`),
    hit: `${FORM} /bin/echo $(cat /home/ubuntu/x)`,
  },
  {
    name: "backticks around a home path on an Ubuntu_Form line",
    md: block("sh", `${FORM} /bin/echo \`cat ~/x\``),
    hit: `${FORM} /bin/echo \`cat ~/x\``,
  },
  {
    name: "a ~~~ block with rm of the home",
    md: `${TILDE_FENCE}\nrm /home/ubuntu/x\n${TILDE_FENCE}`,
    hit: "rm /home/ubuntu/x",
  },
  {
    name: "a console block with rm of the home",
    md: block("console", "rm /home/ubuntu/x"),
    hit: "rm /home/ubuntu/x",
  },
  {
    name: "an unclosed fence",
    md: `Intro.\n\n${FENCE}sh\nrm /home/ubuntu/x\n\nMore text.`,
    hit: "unclosed fence",
  },
  {
    name: "a bad line after an unclosed fence is still returned",
    md: `Intro.\n\n${FENCE}sh\nrm /home/ubuntu/x\n\nMore text.`,
    hit: "rm /home/ubuntu/x",
  },
  {
    name: "a two-line command joined by a backslash, home on the second line",
    md: block("sh", "install -d -m 0755 \\", "  /home/ubuntu/aavi-watch-tools"),
    hit: "install -d -m 0755 /home/ubuntu/aavi-watch-tools",
  },
  {
    name: "a cd into the home earlier on the same line",
    md: block("sh", "cd /home/ubuntu/x && rm y"),
    hit: "cd /home/ubuntu/x && rm y",
  },
  {
    name: "a home path in the second part of a line",
    md: block("sh", "true; cat ~ubuntu/x | wc -l"),
    hit: "true; cat ~ubuntu/x | wc -l",
  },
  {
    name: "chown of $HOME in a sh block",
    md: block("sh", "chown ubuntu $HOME/x"),
    hit: "chown ubuntu $HOME/x",
  },
];

const ROOT_ALLOWED: Allowed[] = [
  { name: "cd into the app folder alone", md: block("sh", "cd /home/ubuntu/.kiro/crew/apps/aavi-watch") },
  {
    name: "an Ubuntu_Form line",
    md: block("sh", `${FORM} /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew cron list`),
  },
  {
    name: "the for loop with the test in the Ubuntu_Form",
    md: block("sh", `for i in $(seq 3); do ${FORM} test -e /home/ubuntu/x && break; done`),
  },
  {
    name: "a json block of home paths",
    md: block("json", '["/home/ubuntu", "/home/ubuntu/.kiro/crew/apps/aavi-watch", "/home/ubuntu/.aavi-watch-state"]'),
  },
  { name: "root can enter the home", md: "Root can enter `/home/ubuntu` even though its mode is 0750." },
  { name: "the onboard sentence", md: ONBOARD_SENTENCE },
  {
    name: "Ubuntu_Form lines after a cd into the home",
    md: block("sh", "cd /home/ubuntu/x", "", "# check", `${FORM} /bin/ls`),
  },
  { name: "open-pr runs as ubuntu", md: "`open-pr.mjs` runs as `ubuntu`." },
  {
    name: "a path span is a reference, not a command",
    md: "The settings are in `/home/ubuntu/.kiro/crew/config.json`.",
  },
  {
    name: "a step that cds into the app folder and starts the onboard script in the Ubuntu_Form",
    md: "1. Run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`.\n2. Start the script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh --city x`.",
  },
  {
    name: "a ~~~ json block of home paths",
    md: `${TILDE_FENCE}json\n["/home/ubuntu", "~/x"]\n${TILDE_FENCE}`,
  },
  {
    name: "an Ubuntu_Form line continued with a backslash",
    md: block("sh", `${FORM} /usr/bin/ls \\`, "  /home/ubuntu/x"),
  },
  {
    name: "two Ubuntu_Form commands joined by &&",
    md: block("sh", `${FORM} /bin/true && ${FORM} /bin/false`),
  },
  { name: "an assignment span that names the home", md: "Set `HOME=/home/ubuntu` first." },
  { name: "a span that names no home path", md: "Run `ls /tmp` to look." },
];

const RUNAS_FLAGGED = [
  "Run as `ubuntu`.",
  "Run as the `ubuntu` user.",
  "run this as ubuntu",
  "Check, as `ubuntu`, that the folder is sealed.",
  "As the `ubuntu` user, run:",
  "run these Crew commands as `ubuntu` from your root shell",
  "Log in as `ubuntu`.",
  "As `ubuntu` run:",
  "AS UBUNTU, list the files.",
];
const RUNAS_ALLOWED = [
  "The census job runs as `ubuntu`.",
  "Run these as the user Kiro Crew runs as.",
  "Crew's config belongs to `ubuntu`.",
  ONBOARD_SENTENCE,
  "`open-pr.mjs` runs as `ubuntu`.",
  "# Runs as ubuntu outside the Sandbox.",
  "The job is running as `ubuntu` today.",
];

const SCRIPT_FLAGGED: Flagged[] = [
  {
    name: "cd to a folder other than /opt/aavi-watch-src",
    md: block("sh", "cd /home/ram/aavi-watch", "sh ops/census-push/install.sh"),
    hit: "sh ops/census-push/install.sh",
  },
  {
    name: "a run line with no cd before it",
    md: block("sh", "sh ops/census-push/root-copy.sh"),
    hit: "sh ops/census-push/root-copy.sh",
  },
  {
    name: "a numbered prose step",
    md: "2. Run `ops/census-push/install.sh`.",
    hit: "Run `ops/census-push/install.sh`.",
  },
  { name: "uninstall.sh as root in prose", md: UNINSTALL_SENTENCE, hit: UNINSTALL_SENTENCE },
  { name: "then run in prose", md: THEN_RUN_SENTENCE, hit: THEN_RUN_SENTENCE },
  {
    name: "a cd into the home later on the same line, after an earlier cd into /opt/aavi-watch-src",
    md: `${block("sh", "cd /opt/aavi-watch-src")}\n\n${block("sh", "cd /home/ubuntu/x && sh ops/census-push/install.sh")}`,
    hit: "cd /home/ubuntu/x && sh ops/census-push/install.sh",
  },
  {
    name: "an absolute run under /home/ubuntu",
    md: block("sh", "sh /home/ubuntu/x/install.sh"),
    hit: "sh /home/ubuntu/x/install.sh",
  },
  { name: "a run under ~/", md: block("sh", "sh ~/x/install.sh"), hit: "sh ~/x/install.sh" },
  { name: "a run under $HOME", md: block("sh", "sh $HOME/x/install.sh"), hit: "sh $HOME/x/install.sh" },
  {
    name: "an absolute run outside /opt and the root install folders",
    md: block("sh", "sh /tmp/aavi/uninstall.sh"),
    hit: "sh /tmp/aavi/uninstall.sh",
  },
  {
    name: "an Ubuntu_Form command followed by a root run with no cd",
    md: block("sh", `${FORM} /bin/true && sh ops/census-push/install.sh`),
    hit: `${FORM} /bin/true && sh ops/census-push/install.sh`,
  },
  {
    name: "a relative run in a console block",
    md: block("console", "sh ops/census-push/install.sh"),
    hit: "sh ops/census-push/install.sh",
  },
  {
    name: "an unclosed fence",
    md: `${FENCE}sh\nsh ops/census-push/install.sh\n\nMore text.`,
    hit: "unclosed fence",
  },
  {
    name: "a bad run after an unclosed fence is still returned",
    md: `${FENCE}sh\nsh ops/census-push/install.sh\n\nMore text.`,
    hit: "sh ops/census-push/install.sh",
  },
  {
    name: "a two-line run joined by a backslash",
    md: block("sh", "sh \\", "  ops/census-push/install.sh"),
    hit: "sh ops/census-push/install.sh",
  },
  {
    name: "the word run in capitals",
    md: "Do it now: RUN `sh ops/census-push/root-copy.sh`.",
    hit: "Do it now: RUN `sh ops/census-push/root-copy.sh`.",
  },
  {
    name: "run in the middle of a sentence",
    md: "You can also run `install.sh` by hand when the clone is ready.",
    hit: "You can also run `install.sh` by hand when the clone is ready.",
  },
];
const SCRIPT_ALLOWED: Allowed[] = [
  {
    name: "cd to /opt/aavi-watch-src in one block, the script in a later block",
    md: `${block("sh", "cd /opt/aavi-watch-src")}\n\nThen:\n\n${block("sh", "sh ops/census-push/root-copy.sh")}`,
  },
  { name: "the script by its /opt path", md: block("sh", "sh /opt/aavi-watch-src/ops/census-push/install.sh") },
  { name: "a prose step that names /opt", md: "2. Run `sh /opt/aavi-watch-src/ops/census-push/install.sh` as root." },
  {
    name: "a prose step that names /opt first",
    md: "From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root.",
  },
  { name: "a script under /usr/local/sbin", md: block("sh", "sh /usr/local/sbin/aavi-egress.sh") },
  { name: "a script under /opt/aavi-census", md: block("sh", "sh /opt/aavi-census/run.sh") },
  { name: "a script under /opt/aavi-bot", md: block("sh", "/opt/aavi-bot/start.sh") },
  {
    name: "cd to /opt/aavi-watch-src and the run on one line",
    md: block("sh", "cd /opt/aavi-watch-src && sh ops/census-push/uninstall.sh"),
  },
  {
    name: "an Ubuntu_Form command that starts the onboard script",
    md: block("sh", `${FORM} /bin/sh scripts/onboard.sh --city x`),
  },
  { name: "the onboard sentence", md: ONBOARD_SENTENCE },
  { name: "open-pr runs as ubuntu", md: "`open-pr.mjs` runs as `ubuntu`." },
  {
    name: "a ~~~ block that cds to /opt and runs",
    md: `${TILDE_FENCE}bash\ncd /opt/aavi-watch-src\nsh ops/census-push/install.sh\n${TILDE_FENCE}`,
  },
  { name: "a json block that names a script", md: block("json", '{"run": "ops/census-push/install.sh"}') },
];

const WRITABLE_FLAGGED = [
  "Do not start it through a login shell. A login shell reads files in the home folder that the Sandbox can write.",
  "Never start the Fix_Job or an onboarding job from Crew's Run button. That start writes no Lease, so the Gateway and the script cannot see the session and may start a second one beside it. Start runs through `scripts/onboard.sh` or let the Gateway start them. Work as root (`sudo -s`), run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`, then start the script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...`, and never through a login shell, which reads files that the Sandbox can write.",
  "# Runs as ubuntu outside the Sandbox, and the Sandbox can write ubuntu's home. So the",
];
const WRITABLE_ALLOWED = [
  "Do not start it through a login shell. A login shell runs start-up files from the home folder, and the script must start with only the settings on its command line.",
  "Never start the Fix_Job or an onboarding job from Crew's Run button. Work as root (`sudo -s`), run `cd /home/ubuntu/.kiro/crew/apps/aavi-watch`, then start the script as `sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh ...`, and never through a login shell, which runs start-up files from the home folder.",
  "# Runs as ubuntu outside the Sandbox. The Sandbox can write a few folders under ubuntu's home, the exceptions in ops/server/README.md section c. So the tools are named by absolute path, PATH is fixed first, curl is told to read no .curlrc, and no file under the home is read as a setting.",
];

describe("UBUNTU_FORM", () => {
  it("is the Ubuntu_Form with one trailing space", () => {
    expect(UBUNTU_FORM).toBe("sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin ");
  });
});

describe("old checks, kept only to show why they were replaced (Requirement 48.12)", () => {
  const oldRunAs = /run as\s+`?ubuntu`?/i;

  it.each(RUNAS_FLAGGED.slice(1, 5))("the old run-as pattern misses %j and runAsUbuntu flags it", (line) => {
    expect(oldRunAs.test(line)).toBe(false);
    expect(runAsUbuntu(line)).toEqual([line]);
  });
});

describe("rootCommandsOnHome", () => {
  it.each(ROOT_FLAGGED)("flags: $name", ({ md, hit }) => {
    expect(rootCommandsOnHome(md).some((r) => r.includes(hit))).toBe(true);
  });
  it.each(ROOT_ALLOWED)("allows: $name", ({ md }) => {
    expect(rootCommandsOnHome(md)).toEqual([]);
  });
  it("returns the unclosed fence and the bad line after it, and the lines after the fence do not hide", () => {
    const md = `${FENCE}sh\ntrue\n\nSome prose.\n\nrm /home/ubuntu/x`;
    expect(rootCommandsOnHome(md)).toEqual(["rm /home/ubuntu/x", "unclosed fence"]);
  });
  it("does not report an unclosed fence for a closed fence", () => {
    expect(rootCommandsOnHome(block("sh", "true"))).toEqual([]);
  });
  it("closes a tilde fence only with tildes", () => {
    const md = `${TILDE_FENCE}sh\ntrue\n${FENCE}\n${TILDE_FENCE}`;
    expect(rootCommandsOnHome(md)).toEqual([]);
    expect(rootCommandsOnHome(`${TILDE_FENCE}sh\ntrue\n${FENCE}`)).toEqual(["unclosed fence"]);
  });
  it("reads a yaml and a toml block as data", () => {
    expect(rootCommandsOnHome(block("yaml", "path: rm /home/ubuntu/x"))).toEqual([]);
    expect(rootCommandsOnHome(block("toml", "path = 'rm ~/x'"))).toEqual([]);
  });
});

describe("runAsUbuntu", () => {
  it.each(RUNAS_FLAGGED)("flags %j", (line) => {
    expect(runAsUbuntu(line)).toEqual([line]);
  });
  it.each(RUNAS_ALLOWED)("allows %j", (line) => {
    expect(runAsUbuntu(line)).toEqual([]);
  });
  it("returns a line joined by a backslash as the joined text", () => {
    expect(runAsUbuntu("Do this \\\n  as `ubuntu`.")).toEqual(["Do this as `ubuntu`."]);
  });
  it("flags a second match on a line that also holds an allowed one", () => {
    const line = "It runs as `ubuntu`, so log in as `ubuntu`.";
    expect(runAsUbuntu(line)).toEqual([line]);
  });
});

describe("rootScriptRunsOutsideOpt", () => {
  it.each(SCRIPT_FLAGGED)("flags: $name", ({ md, hit }) => {
    expect(rootScriptRunsOutsideOpt(md).some((r) => r.includes(hit))).toBe(true);
  });
  it.each(SCRIPT_ALLOWED)("allows: $name", ({ md }) => {
    expect(rootScriptRunsOutsideOpt(md)).toEqual([]);
  });
});

describe("homeWritableWording", () => {
  it.each(WRITABLE_FLAGGED)("flags %j", (line) => {
    expect(homeWritableWording(line)).toEqual([line]);
  });
  it.each(WRITABLE_ALLOWED)("allows %j", (line) => {
    expect(homeWritableWording(line)).toEqual([]);
  });
});

// **Property 58: The doc rules flag every bad fixture and allow every good one**
// **Validates: Requirements 48.1, 48.3, 48.4, 48.5, 48.6, 48.7, 48.8, 48.9, 48.10, 48.11**
describe("Property 58", () => {
  it("flags the line or sentence of every bad fixture", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ROOT_FLAGGED),
        fc.constantFrom(...SCRIPT_FLAGGED),
        fc.constantFrom(...RUNAS_FLAGGED),
        fc.constantFrom(...WRITABLE_FLAGGED),
        (root, script, runAs, writable) => {
          expect(rootCommandsOnHome(root.md).some((r) => r.includes(root.hit))).toBe(true);
          expect(rootScriptRunsOutsideOpt(script.md).some((r) => r.includes(script.hit))).toBe(true);
          expect(runAsUbuntu(`intro\n${runAs}\noutro`)).toEqual([runAs]);
          expect(homeWritableWording(`intro\n${writable}\noutro`)).toEqual([writable]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("returns an empty list from all four functions on any order of allowed fixtures", () => {
    const units: string[] = [
      ...ROOT_ALLOWED.map((f) => f.md),
      ...SCRIPT_ALLOWED.map((f) => f.md),
      ...RUNAS_ALLOWED,
      ...WRITABLE_ALLOWED,
    ];
    fc.assert(
      fc.property(fc.shuffledSubarray(units, { minLength: 1 }), (picked) => {
        const md = picked.join("\n\n");
        expect(rootCommandsOnHome(md)).toEqual([]);
        expect(runAsUbuntu(md)).toEqual([]);
        expect(rootScriptRunsOutsideOpt(md)).toEqual([]);
        expect(homeWritableWording(md)).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});

// **Property 64: The general doc rules flag every bad fixture and allow every good one**
// **Validates: Requirements 54.1, 54.2, 54.3, 54.4, 54.5, 54.6, 54.7, 54.8, 54.9, 54.10, 54.11, 54.12, 54.13, 54.14, 54.15, 54.16, 54.17, 54.20**
describe("Property 64", () => {
  const SHELL_INFOS = ["", "sh", "bash", "shell", "console", "text", "zsh", "output"];
  const DATA_INFOS = ["json", "yaml", "toml", "JSON"];
  const BAD_ROOT_LINES = [
    "rm /home/ubuntu/x",
    "cat $HOME/x",
    "cat ${HOME}/x",
    "ls ~ubuntu/x",
    "node ~/aavi-watch-tools/open-pr.mjs <branch>",
  ];
  const BAD_RUN_LINES = ["sh ops/census-push/install.sh", "sh /tmp/uninstall.sh", "sh ~/install.sh"];

  it("returns the same result for a flagged fixture with backtick fences and with tilde fences", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ROOT_FLAGGED),
        fc.constantFrom(...SCRIPT_FLAGGED),
        (root, script) => {
          const rootTicks = rootCommandsOnHome(root.md);
          expect(rootTicks.some((r) => r.includes(root.hit))).toBe(true);
          expect(rootCommandsOnHome(toTilde(root.md))).toEqual(rootTicks);
          const scriptTicks = rootScriptRunsOutsideOpt(script.md);
          expect(scriptTicks.some((r) => r.includes(script.hit))).toBe(true);
          expect(rootScriptRunsOutsideOpt(toTilde(script.md))).toEqual(scriptTicks);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("flags every run-as fixture inside surrounding text and allows no flagged line", () => {
    fc.assert(
      fc.property(fc.constantFrom(...RUNAS_FLAGGED), (line) => {
        expect(runAsUbuntu(`intro\n${line}\noutro`)).toEqual([line]);
      }),
      { numRuns: 100 },
    );
  });

  it("reads every block as shell unless its info string is json, yaml or toml", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(FENCE, TILDE_FENCE),
        fc.constantFrom(...SHELL_INFOS),
        fc.constantFrom(...DATA_INFOS),
        fc.constantFrom(...BAD_ROOT_LINES),
        fc.constantFrom(...BAD_RUN_LINES),
        (fence, shellInfo, dataInfo, rootLine, runLine) => {
          const wrap = (info: string, line: string) => `${fence}${info}\n${line}\n${fence}`;
          expect(rootCommandsOnHome(wrap(shellInfo, rootLine))).toEqual([rootLine]);
          expect(rootCommandsOnHome(wrap(dataInfo, rootLine))).toEqual([]);
          expect(rootScriptRunsOutsideOpt(wrap(shellInfo, runLine))).toEqual([runLine]);
          expect(rootScriptRunsOutsideOpt(wrap(dataInfo, runLine))).toEqual([]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("returns unclosed fence and the bad line after it, for both fence kinds", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(FENCE, TILDE_FENCE),
        fc.constantFrom(...SHELL_INFOS),
        fc.constantFrom(...BAD_ROOT_LINES),
        fc.constantFrom(...BAD_RUN_LINES),
        fc.constantFrom(...ROOT_ALLOWED.map((f) => f.md)),
        (fence, info, rootLine, runLine, before) => {
          const rootMd = `${before}\n\n${fence}${info}\ntrue\n\nSome prose.\n\n${rootLine}`;
          expect(rootCommandsOnHome(rootMd)).toContain("unclosed fence");
          expect(rootCommandsOnHome(rootMd)).toContain(rootLine);
          const runMd = `${fence}${info}\ntrue\n\nSome prose.\n\n${runLine}`;
          expect(rootScriptRunsOutsideOpt(runMd)).toContain("unclosed fence");
          expect(rootScriptRunsOutsideOpt(runMd)).toContain(runLine);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("gives a command on two lines joined by a backslash the result of the same command on one line", () => {
    const commands = [
      ...BAD_ROOT_LINES.map((c) => ({ c, fn: rootCommandsOnHome })),
      ...BAD_RUN_LINES.map((c) => ({ c, fn: rootScriptRunsOutsideOpt })),
      { c: `${FORM} /usr/bin/ls /home/ubuntu/x`, fn: rootCommandsOnHome },
      { c: `${FORM} /usr/bin/id > /home/ubuntu/f`, fn: rootCommandsOnHome },
    ];
    fc.assert(
      fc.property(fc.constantFrom(...commands), fc.nat(), ({ c, fn }, n) => {
        const spaces = [...c.matchAll(/ /g)].map((m) => m.index as number);
        const at = spaces[n % spaces.length];
        const split = `${c.slice(0, at)} \\\n  ${c.slice(at + 1)}`;
        expect(fn(block("sh", split))).toEqual(fn(block("sh", c)));
      }),
      { numRuns: 100 },
    );
  });

  it("returns an empty list from all four functions on any order of allowed fixtures, with either fence", () => {
    const units: string[] = [
      ...ROOT_ALLOWED.map((f) => f.md),
      ...SCRIPT_ALLOWED.map((f) => f.md),
      ...RUNAS_ALLOWED,
      ...WRITABLE_ALLOWED,
    ];
    fc.assert(
      fc.property(fc.shuffledSubarray(units, { minLength: 1 }), fc.boolean(), (picked, tilde) => {
        const joined = picked.join("\n\n");
        const md = tilde ? toTilde(joined) : joined;
        expect(rootCommandsOnHome(md)).toEqual([]);
        expect(runAsUbuntu(md)).toEqual([]);
        expect(rootScriptRunsOutsideOpt(md)).toEqual([]);
        expect(homeWritableWording(md)).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });
});
