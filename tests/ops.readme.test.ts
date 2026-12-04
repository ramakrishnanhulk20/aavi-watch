// Covers the passages ops/README.md must hold after the crew-fixes-2 changes.
// Does not cover whether the prose reads well.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  homeWritableWording,
  rootCommandsOnHome,
  rootScriptRunsOutsideOpt,
  runAsUbuntu,
  UBUNTU_FORM as UBUNTU_PREFIX,
} from './helpers/docRules.js';

const readme = readFileSync(new URL('../ops/README.md', import.meta.url), 'utf8');

function section(title: string): string {
  const start = readme.indexOf(title);
  if (start < 0) return '';
  const rest = readme.slice(start + title.length);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
}

const census = readme.slice(readme.indexOf('## Census push'));
const lease = section('## The agent lease');
const scheme = section('## The field fingerprint scheme');
const proof = section('## Prove a fix run reads the skill');

describe('ops/README.md census push section', () => {
  it('has the section', () => {
    expect(readme.indexOf('## Census push')).toBeGreaterThan(-1);
  });

  it.each([
    ['root-owned folder rule', 'owned by root'],
    ['link refusal', 'refuses to run if a link'],
    ['later-ok marker', 'later-ok'],
    ['tail window size', '8 MB'],
    ['skipped bytes count', 'skipped <n>'],
    ['unknown-source code', 'unknown-source'],
    ['constraint code', 'constraint'],
    ['db-error code', 'db-error'],
  ])('states the %s', (_name, phrase) => {
    expect(census).toContain(phrase);
  });

  it('describes the Later_Ok_Label as a statement about the file\'s own lines', () => {
    expect(census).toContain("statement about the file's own lines");
    expect(census).toContain('runs no database statement');
  });

  it('no longer claims a default access rule on the data folder', () => {
    expect(census).not.toMatch(/default ACL/i);
  });
});

const serverReadme = readFileSync(new URL('../ops/server/README.md', import.meta.url), 'utf8');

describe('ops READMEs root copies (Requirement 34.5)', () => {
  const byHand = /^[ \t]*(sudo[ \t]+)?(cp|install[ \t]+-m)[ \t][^\n]*(aavi-egress|mint-token\.mjs|git-credential-aavi-bot|aavi-bot-token\.(service|timer))/m;

  it.each([
    ['ops/README.md', readme],
    ['ops/server/README.md', serverReadme],
  ])('%s no longer tells the owner to copy checkout files by hand', (_name, doc) => {
    expect(doc).not.toMatch(byHand);
  });

  it.each([
    ['ops/README.md', readme],
    ['ops/server/README.md', serverReadme],
  ])('%s tells the owner to run the Root_Copy_Script', (_name, doc) => {
    expect(doc).toContain('ops/census-push/root-copy.sh');
  });
});

describe('ops/README.md End_Line status', () => {
  it("says the status can be the previous run's value and the outcome is the pull request", () => {
    expect(readme).toContain("The status in an End_Line can be the previous run's value");
    expect(readme).toContain('the outcome of a fix run is its pull request');
  });
});

describe('ops/README.md start command (Requirement 39.7)', () => {
  it('tells the owner the exact start command and no login shell', () => {
    expect(readme).toContain(
      'sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh',
    );
    expect(readme).not.toMatch(/sudo\s+-i\b|sudo\s+su\b|\bsu\s+-|--login|bash\s+-l/);
  });

  it('never starts the script with a bare sh or bash', () => {
    expect(readme).not.toMatch(/(^|[`\s])(sh|bash)\s+[^\n`]*onboard\.sh/m);
  });
});

describe('ops/README.md staging script', () => {
  it.each([
    ['Staging_Folder path', '/var/lib/aavi-census/staging'],
    ['folder owner and mode', 'owned by root, group `aavi-census`, mode 0750'],
    ['staging uid argument', '`--staging-uid`'],
    ['the Refusal_Word', '`refused`'],
    ['link refusal on the walk', 'A link at any step is a refusal'],
    ['regular file check', 'regular file'],
    ['one hard link check', 'exactly one hard link'],
    ['both files before copy', 'checks both files before it copies either'],
    ['no environment variable', 'reads no environment variable'],
    ['old entries removed at install', 'strip-acl.py'],
    ['line-start rule', 'A staged copy always starts at the beginning of a line'],
    ['empty file without a newline', 'the staged file is empty'],
    ['dropped record', '`dropped.json`'],
    ['dropped bytes in the report', 'skipped census <n>b'],
    ['unreadable dropped record', '`dropped-unreadable`'],
  ])('states the %s', (_name, phrase) => {
    expect(census).toContain(phrase);
  });
});

describe('ops/README.md lease', () => {
  it('has the section', () => {
    expect(lease).not.toBe('');
  });

  it.each([
    ['kind', '`kind`'],
    ['key', '`key`'],
    ['startedAt', '`startedAt`'],
    ['expiresAt', '`expiresAt`'],
    ['by', '`by`'],
    ['Lease_Term', '3,900 seconds'],
    ['expiry rule', 'a Lease whose `expiresAt` has not passed is held'],
    ['os.link publishing', 'publishes it with `os.link`'],
    ['never rename', 'never uses `rename`'],
    ['held word', '`held`'],
  ])('states the %s', (_name, phrase) => {
    expect(lease).toContain(phrase);
  });

  it('states the one accepted residual risk', () => {
    expect(lease).toContain('a starter that links a new Lease in the instant between the rename and the link back');
  });

  it("tells the owner never to start a job from Crew's Run button, and why", () => {
    expect(lease).toContain("Never start the Fix_Job or an onboarding job from Crew's Run button");
    expect(lease).toContain('That start writes no Lease');
  });

  it('describes the checked removal and its remaining window', () => {
    expect(lease).toContain('renames the Lease to a private name');
    expect(lease).toContain('lease.py remove <by> <key> <startedAt>');
    expect(lease).toContain('between the rename and the link back');
  });

  it('describes the End_Line, its fields and its writer', () => {
    expect(lease).toContain('`fix-end`');
    for (const field of ['at', 'key', 'kind', 'status', 'startedAt']) {
      expect(lease).toContain(`"${field}"`);
    }
    expect(lease).toContain('The Gateway writes this line');
  });
});

describe('ops/README.md fingerprint scheme', () => {
  it('states the rule', () => {
    expect(scheme).toContain(
      'a changed scheme moves the baseline with no flag when the Common_Part is equal',
    );
    expect(scheme).toContain('fields-v1');
  });
});

describe('ops/README.md owner proof', () => {
  it('has the section with steps and an expected result', () => {
    expect(proof).not.toBe('');
    expect(proof).toContain('onboard.sh FIX <key>');
    expect(proof).toContain('skills/onboard-city/SKILL.md');
    expect(proof).toContain('The expected result');
    expect(proof).toMatch(/\n1\. /);
    expect(proof).toMatch(/\n5\. /);
  });
});

describe('ops/README.md rules', () => {
  it('never mentions grant-read', () => {
    expect(readme).not.toContain('grant-read');
  });

  it('holds no em-dash', () => {
    expect(readme).not.toContain('\u2014');
  });

  it('uses no banned word', () => {
    expect(readme).not.toMatch(
      /\b(delve|seamless|robust|leverage|cutting-edge|empower|unlock|revolutionize|game-changer)\w*/i,
    );
  });
});

// Requirements 42.8 to 42.11, 43.1 and 44.1 to 44.5 for ops/README.md.
const CLONE = 'git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src';
const CHOWN = 'chown -R root:root /opt/aavi-watch-src';
const CHMOD = 'chmod -R go-w /opt/aavi-watch-src';
const CD_SRC = 'cd /opt/aavi-watch-src';
const PULL = 'git -C /opt/aavi-watch-src pull --ff-only';
const CD_APP = 'cd /home/ubuntu/.kiro/crew/apps/aavi-watch';
const UBUNTU_FORM = 'sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin';
const KIROCREW_PATH = '/home/ubuntu/.kiro/crew-venv-current/bin/kirocrew';

const readmeLines = readme.split('\n');
const topSections = readme.split(/\n(?=## )/);
const runsScript = /(^|[\s`])(\S*\/)?(root-copy|install)\.sh\b/;
const scriptRunLine = (line: string): boolean =>
  /^(sh |bash )?(ops\/census-push\/|\/opt\/aavi-watch-src\/ops\/census-push\/)?(root-copy|install)\.sh\b/.test(line) ||
  /^\d+\. Run `[^`]*(root-copy|install)\.sh`/.test(line) ||
  /^\d+\. From `\/opt\/aavi-watch-src`, run `sh [^`]*(root-copy|install)\.sh`/.test(line) ||
  /^sh [^\s]*(root-copy|install)\.sh\b/.test(line);

describe('ops/README.md owner commands (Requirement 44)', () => {
  it('tells the owner to work as root with sudo -s', () => {
    expect(readme).toContain('sudo -s');
  });

  it('starts every Onboard_Script command after the cd, in the Ubuntu_Form', () => {
    const commandLines = readmeLines.filter((l) => l.includes('/bin/sh scripts/onboard.sh'));
    expect(commandLines.length).toBeGreaterThan(0);
    for (const line of commandLines) {
      expect(line, line).toContain(CD_APP);
      expect(line, line).toContain(`${UBUNTU_FORM} /bin/sh scripts/onboard.sh`);
    }
  });

  it('gives every kirocrew command in the Ubuntu_Form with the Kirocrew_Path', () => {
    let count = 0;
    for (const m of readme.matchAll(/kirocrew/g)) {
      count += 1;
      const lineStart = readme.lastIndexOf('\n', m.index) + 1;
      const before = readme.slice(lineStart, m.index);
      expect(before, readmeLines[readme.slice(0, m.index).split('\n').length - 1]).toMatch(
        new RegExp(
          `${UBUNTU_FORM.replace(/[/.]/g, '\\$&')} /home/ubuntu/\\.kiro/crew-venv-current/bin/$`,
        ),
      );
    }
    expect(count).toBeGreaterThan(0);
    expect(readme).toContain(`${UBUNTU_FORM} ${KIROCREW_PATH} cron list`);
  });

  it('holds no versioned venv path', () => {
    expect(readme).not.toMatch(/crew-venv-(?!current)/);
  });

  it('never tells the owner to run as ubuntu in any wording', () => {
    expect(runAsUbuntu(readme)).toEqual([]);
  });
});

describe('ops/README.md one install path (Requirement 42)', () => {
  it('gives the clone, chown, chmod and cd commands in this order', () => {
    const at = [CLONE, CHOWN, CHMOD, CD_SRC].map((c) => readme.indexOf(c));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('gives the update line, then chown, chmod and the script', () => {
    const pull = readme.indexOf(PULL);
    expect(pull).toBeGreaterThan(-1);
    const after = readme.slice(pull);
    expect(after.indexOf(CHOWN)).toBeGreaterThan(-1);
    expect(after.indexOf(CHMOD)).toBeGreaterThan(after.indexOf(CHOWN));
  });

  it('puts the commands before every script run, in the same top section', () => {
    const runs = readmeLines.filter(scriptRunLine);
    expect(runs.length).toBeGreaterThanOrEqual(2);
    for (const sec of topSections) {
      const body = sec.split('\n');
      const idx = body.findIndex(scriptRunLine);
      if (idx < 0) continue;
      const head = body.slice(0, idx).join('\n');
      for (const c of [CLONE, CHOWN, CHMOD, CD_SRC, PULL]) {
        expect(head, `${body[0]}: ${c}`).toContain(c);
      }
    }
  });

  it('says to run the commands as root, before the script line', () => {
    expect(readme.indexOf('sudo -s')).toBeGreaterThan(-1);
    expect(readme.indexOf('sudo -s')).toBeLessThan(readme.indexOf(CLONE));
  });

  it('gives the reason in one sentence, and that dist/ is committed', () => {
    expect(readme).toContain('the scripts refuse any checkout that a user other than root can change');
    expect(readme).toContain('`dist/` is committed');
    expect(readme).toContain('no build runs as root');
  });

  it('says why a clone and not a copy', () => {
    expect(readme).toContain('A clone takes exactly what is published');
    expect(readme).toContain("including its `.git` config");
  });

  it('has no cp -a and no copy or placement of a checkout', () => {
    expect(readme).not.toMatch(/\bcp\s+-[a-zA-Z]*[ar]/);
    expect(readme).not.toMatch(/\b(copy|place) (this|the) (checkout|repository)/i);
    expect(readme).not.toContain('from the root of this repository');
  });

  it('runs neither script from any folder but /opt/aavi-watch-src', () => {
    for (const m of readme.matchAll(/\bcd\s+(\S+)/g)) {
      expect(['/opt/aavi-watch-src', '/home/ubuntu/.kiro/crew/apps/aavi-watch']).toContain(
        m[1].replace(/[`.,]+$/, ''),
      );
    }
    for (const line of readmeLines.filter((l) => runsScript.test(l) && /\b(sh|bash)\s/.test(l))) {
      expect(line).not.toMatch(/\/home\/|~\//);
    }
  });
});

describe('ops/README.md daily cap (Requirement 43.1)', () => {
  it('says a run counts if either its start line or its Ledger entry exists, and once if both', () => {
    const para = readme.split('\n\n').find((p) => /toward the daily cap/i.test(p)) ?? '';
    expect(para).toMatch(/start line/);
    expect(para).toMatch(/Ledger entry/);
    expect(para).toMatch(/either/);
    expect(para).toMatch(/once/);
  });
});

// Requirement 52 (Property 63), the shared doc rules, and the End_Line wording after task 16.12.
const INSTALL_DIR = `${UBUNTU_PREFIX}/usr/bin/install -d -m 0755 /home/ubuntu/aavi-watch-tools`;
const INSTALL_TOOL = `${UBUNTU_PREFIX}/usr/bin/install -m 0755 /opt/aavi-watch-src/ops/open-pr.mjs /home/ubuntu/aavi-watch-tools/open-pr.mjs`;

describe('ops/README.md shared doc rules (Property 63)', () => {
  it('names no root command on /home/ubuntu', () => {
    expect(rootCommandsOnHome(readme)).toEqual([]);
  });

  it('never tells the owner to run as ubuntu in a wording the old check missed', () => {
    expect(runAsUbuntu(readme)).toEqual([]);
  });

  it('runs no root script from outside /opt/aavi-watch-src', () => {
    expect(rootScriptRunsOutsideOpt(readme)).toEqual([]);
  });

  it('holds at least one line that runs a root script', () => {
    expect(readmeLines.some((l) => /^sh \S*(root-copy|install)\.sh\b/.test(l.trim()))).toBe(true);
  });

  it('does not say the home folder is writable by the Sandbox', () => {
    expect(homeWritableWording(readme)).toEqual([]);
    expect(readme).toContain('which runs start-up files from the home folder');
  });
});

describe('ops/README.md pull request tool install (Requirement 52)', () => {
  it('installs the tool as ubuntu with the two long-form commands, from /opt/aavi-watch-src', () => {
    expect(readmeLines).toContain(INSTALL_DIR);
    expect(readmeLines).toContain(INSTALL_TOOL);
    expect(readmeLines.indexOf(INSTALL_DIR)).toBeLessThan(readmeLines.indexOf(INSTALL_TOOL));
  });

  it('has no root install line that names the ubuntu home', () => {
    expect(readme).not.toMatch(/^install [^\n]*-o ubuntu[^\n]*$/m);
    expect(readme).toContain('`ubuntu` owns the folder and the file it makes.');
  });

  it('says the daily cap counts an End_Line by its start day', () => {
    expect(readme).not.toContain('does not count toward the runs of the day');
    expect(readme).not.toContain('An End_Line counts for nothing');
    const cap = section('### The daily cap');
    expect(cap).toMatch(/End_Line/);
    expect(cap).toMatch(/startedAt/);
  });
});

// Task 16.21: the long form, and five passages that name the command that runs.
const LS_LEASE = `${UBUNTU_FORM} /usr/bin/ls -l /home/ubuntu/.aavi-watch-state/agent.lease`;
const CAT_LEASE = `${UBUNTU_FORM} /usr/bin/cat /home/ubuntu/.aavi-watch-state/agent.lease`;
const OPEN_PR_RUN = `${UBUNTU_FORM} /usr/local/bin/node /home/ubuntu/aavi-watch-tools/open-pr.mjs <branch> <title> <body-file>`;
const LONG_FORM_DEFINITION = `the prefix \`${UBUNTU_FORM}\` followed by the full path of the program`;

describe('ops/README.md the long form and the five passages (task 16.21)', () => {
  it('defines the long form once, in the sentence of its first use', () => {
    expect(readme.split(LONG_FORM_DEFINITION)).toHaveLength(2);
    const uses = [...readme.matchAll(/the long form/gi)].map((m) => m.index ?? -1);
    expect(uses.length).toBeGreaterThan(0);
    const definedAt = readme.indexOf(LONG_FORM_DEFINITION);
    const sentenceStart = readme.lastIndexOf('\n', uses[0]) + 1;
    expect(definedAt).toBeGreaterThanOrEqual(sentenceStart);
    expect(definedAt).toBeLessThan(readme.indexOf('\n', uses[0]));
  });

  it('step 1 of the proof names the ls command in the long form', () => {
    expect(proof).toContain(`\`${LS_LEASE}\` should report that the file does not exist`);
  });

  it('step 3 of the proof names the command that reads the Lease', () => {
    expect(proof).toContain(CAT_LEASE);
  });

  it('runs open-pr.mjs by hand through the long form with the full node path', () => {
    expect(readmeLines).toContain(OPEN_PR_RUN);
    expect(readme).toContain('The fix agent runs as `ubuntu` and starts `open-pr.mjs` inside its own session, as the skill says.');
    expect(readme).toContain('`/usr/local/bin/node` links to the root-owned Node in `/opt/nodejs`');
    expect(readme).not.toMatch(/^node ~\//m);
  });

  it('removes census push from /opt/aavi-watch-src', () => {
    expect(readme).toContain('From `/opt/aavi-watch-src`, run `sh ops/census-push/uninstall.sh` as root.');
  });
});

// Task 16.24: four text fixes (Requirement 58, Property 67).
const CAT_AGENT = `${UBUNTU_FORM} /usr/bin/cat /home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json`;
const GIT_HELPER = `${UBUNTU_FORM} /usr/bin/git config --global credential.https://github.com.helper /opt/aavi-bot/git-credential-aavi-bot`;
const grant = section("## Check the agent's tool grant at install");

// Every piece of code in the file: the lines of fenced blocks and the inline code spans of the prose.
function codePieces(doc: string): { text: string; line: number }[] {
  const pieces: { text: string; line: number }[] = [];
  let fenced = false;
  doc.split('\n').forEach((text, i) => {
    if (/^\s*(`{3,}|~{3,})/.test(text)) {
      fenced = !fenced;
      return;
    }
    if (fenced) {
      pieces.push({ text, line: i + 1 });
      return;
    }
    for (const m of text.matchAll(/`([^`]+)`/g)) pieces.push({ text: m[1], line: i + 1 });
  });
  return pieces;
}

describe('ops/README.md four text fixes (task 16.24)', () => {
  it('step 2 of the tool grant check holds the cat command exactly', () => {
    expect(grant).toContain(
      'Crew registers the file as `/home/ubuntu/.kiro/agents/aavi-watch--aavi-onboarder.json` and starts the agent by its declared name `aavi-onboarder`. ' +
        `Confirm that the file exists and declares that name: \`${CAT_AGENT}\`.`,
    );
  });

  it('every Ubuntu_Form command in a fenced block or inline code span names its program by a full path', () => {
    const prefix = `${UBUNTU_FORM} `;
    const bad: string[] = [];
    let seen = 0;
    for (const { text, line } of codePieces(readme)) {
      for (let at = text.indexOf(prefix); at > -1; at = text.indexOf(prefix, at + 1)) {
        seen += 1;
        if (text[at + prefix.length] !== '/') bad.push(`line ${line}: ${text}`);
      }
    }
    expect(seen).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });

  it('the git credential command names git by its full path', () => {
    expect(readmeLines).toContain(GIT_HELPER);
  });

  it('says the body file must be readable by ubuntu', () => {
    expect(readme).toContain('The body file must be readable by `ubuntu`, or `open-pr.mjs` prints `body-unreadable`.');
  });

  it('says the uninstall script runs only from the root-owned clone', () => {
    expect(readme).toContain(
      'Like the install script, it refuses to run unless its own file, the helper beside it and every folder above them are owned by root, with no write bit for others and no link, so it runs only from the root-owned clone.',
    );
  });

  it('keeps the four Doc_Rules functions at [] on the whole file', () => {
    expect(rootCommandsOnHome(readme)).toEqual([]);
    expect(runAsUbuntu(readme)).toEqual([]);
    expect(rootScriptRunsOutsideOpt(readme)).toEqual([]);
    expect(homeWritableWording(readme)).toEqual([]);
  });
});

describe('ops/README.md and ops/server/README.md together (task 16.14 landed)', () => {
  it('the server readme still passes the shared rules the old checks above apply to it', () => {
    expect(serverReadme).toContain('ops/census-push/root-copy.sh');
    expect(rootScriptRunsOutsideOpt(serverReadme)).toEqual([]);
  });
});
