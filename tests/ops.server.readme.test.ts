// Covers the passages ops/server/README.md must hold after the crew-fixes-2 changes
// (Requirements 42.8 to 42.11, 44.1 to 44.5, 45.1 to 45.9).
// Does not cover whether the prose reads well.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  homeWritableWording,
  rootCommandsOnHome,
  rootScriptRunsOutsideOpt,
  runAsUbuntu,
} from './helpers/docRules.js';

const doc = readFileSync(new URL('../ops/server/README.md', import.meta.url), 'utf8');
const lines = doc.split('\n');

const CLONE = 'git clone --depth 1 https://github.com/ramakrishnanhulk20/aavi-watch.git /opt/aavi-watch-src';
const CHOWN = 'chown -R root:root /opt/aavi-watch-src';
const CHMOD = 'chmod -R go-w /opt/aavi-watch-src';
const CD_SRC = 'cd /opt/aavi-watch-src';
const PULL = 'git -C /opt/aavi-watch-src pull --ff-only';
const UBUNTU_FORM = 'sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin';
const KIROCREW = `${UBUNTU_FORM} /home/ubuntu/.kiro/crew-venv-current/bin/kirocrew`;

const READONLY_PATHS = [
  '/home/ubuntu',
  '/home/ubuntu/.kiro/crew/apps/aavi-watch',
  '/home/ubuntu/.aavi-watch-state',
];
const EXCEPTIONS = [
  '/home/ubuntu/.kiro/crew/apps/aavi-watch/data',
  '/home/ubuntu/.kiro/sessions',
  '/home/ubuntu/.kiro/session-index',
  '/home/ubuntu/.kiro/session-leases',
  '/home/ubuntu/.kiro/session-relationships',
  '/home/ubuntu/.kiro/logs',
  '/home/ubuntu/.kiro/memories',
  '/home/ubuntu/.kiro/identities',
  '/home/ubuntu/.kiro/settings',
  '/home/ubuntu/.kiro/mates',
  '/home/ubuntu/aavi-onboard',
  '/home/ubuntu/.npm',
  '/home/ubuntu/.cache',
  '/home/ubuntu/.local/share/vitest',
];

function sectionC(): string {
  const start = doc.indexOf('\n## c. ');
  if (start < 0) return '';
  const rest = doc.slice(start + 1);
  const next = rest.slice(3).search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next + 3);
}
const c = sectionC();

function configBlock(): { agent?: Record<string, string[]> } {
  const m = c.match(/```json\n([\s\S]*?)\n```/);
  return m ? JSON.parse(m[1]) : {};
}

describe('ops/server/README.md section c lists (Requirement 45.2, 45.3, 45.6)', () => {
  it('has section c', () => {
    expect(c).not.toBe('');
  });

  it('holds the three read-only paths exactly, in order', () => {
    expect(configBlock().agent?.sandbox_readonly_paths).toEqual(READONLY_PATHS);
  });

  it('holds the fourteen exceptions exactly, in order, and not ~/.kiro/crew', () => {
    const ex = configBlock().agent?.sandbox_readonly_exceptions;
    expect(ex).toEqual(EXCEPTIONS);
    expect(ex).not.toContain('/home/ubuntu/.kiro/crew');
    expect(ex).not.toContain('~/.kiro/crew');
  });

  it('says that Crew refuses an exception that holds its own guards', () => {
    expect(c).toMatch(/Crew refuses an exception/);
  });
});

function tokenOf(setting: string): string | undefined {
  const re = new RegExp(`${KIROCREW.replace(/[/.]/g, '\\$&')} config set ${setting} --value-base64=(\\S+)`);
  return c.match(re)?.[1];
}
const compact = (list: string[]) => JSON.stringify(list);
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');

describe('ops/server/README.md section c settings (Requirement 51.1 to 51.5, 51.8)', () => {
  it('sets each list with a config set command whose token decodes to the test list', () => {
    for (const [setting, list] of [
      ['agent.sandbox_readonly_paths', READONLY_PATHS],
      ['agent.sandbox_readonly_exceptions', EXCEPTIONS],
    ] as const) {
      const token = tokenOf(setting);
      expect(token, setting).toBeDefined();
      const decoded = Buffer.from(token as string, 'base64').toString('utf8');
      expect(decoded).toBe(compact([...list]));
      expect(token).toBe(b64(compact([...list])));
    }
  });

  it('follows the two set commands with the two matching get commands, and keeps the JSON block', () => {
    const at = [
      'config set agent.sandbox_readonly_paths',
      'config set agent.sandbox_readonly_exceptions',
      'config get agent.sandbox_readonly_paths',
      'config get agent.sandbox_readonly_exceptions',
    ].map((x) => c.indexOf(`${KIROCREW} ${x}`));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(configBlock().agent?.sandbox_readonly_paths).toEqual(READONLY_PATHS);
    expect(configBlock().agent?.sandbox_readonly_exceptions).toEqual(EXCEPTIONS);
  });

  it('holds the do-not-edit sentence', () => {
    expect(c).toContain(
      'Do not edit config.json by hand: Crew 0.13.1 holds an edit made outside Crew for review until it is applied with `config pending apply`.',
    );
  });

  it('holds no chown, no edit as root and no config pending step', () => {
    expect(c).not.toMatch(/\bchown\b/);
    expect(c).not.toMatch(/Edit the file as root/i);
    expect(c).not.toMatch(/config pending (list|apply)\b[^\n]*(<hash>|config\.json)/);
    expect(c).not.toContain('config pending list');
    expect(c).not.toContain('<hash>');
  });

  it('gives the proof with a short command job and its removal', () => {
    expect(c).toMatch(/command job/i);
    expect(c).toMatch(/\bremov\w*\b[^\n]*\bjob\b|\bjob\b[^\n]*\bremov\w*\b/i);
    expect(c).toContain(`${KIROCREW} cron add`);
    expect(c).toContain(`${KIROCREW} cron remove`);
  });

  it('holds no sentence about what an agent could do without the setting', () => {
    expect(c).not.toMatch(/\bcould\b/i);
    expect(c).not.toMatch(/\botherwise\b/i);
    expect(c).not.toMatch(/\bwithout this\b/i);
  });

  it('names the section as hardening in the summary table row', () => {
    const row = lines.find((l) => /^\| c\. /.test(l)) ?? '';
    expect(row).toMatch(/read-only/);
    expect(row).not.toMatch(/app folder/i);
  });
});

describe('ops/server/README.md owner commands (Requirement 44)', () => {
  it('tells the owner to work as root with sudo -s', () => {
    expect(doc).toContain('sudo -s');
  });

  it('gives every kirocrew command in the Ubuntu_Form with the Kirocrew_Path', () => {
    let count = 0;
    for (const m of doc.matchAll(/kirocrew(?!\.service)/g)) {
      count += 1;
      const lineStart = doc.lastIndexOf('\n', m.index) + 1;
      const before = doc.slice(lineStart, m.index);
      const escaped = UBUNTU_FORM.replace(/[/.]/g, '\\$&');
      expect(before, doc.slice(lineStart, doc.indexOf('\n', m.index))).toMatch(
        new RegExp(`${escaped} /home/ubuntu/\\.kiro/crew-venv-current/bin/$`),
      );
    }
    expect(count).toBeGreaterThan(0);
  });

  it('holds no versioned venv path', () => {
    expect(doc).not.toMatch(/crew-venv-(?!current)/);
  });

  it('never tells the owner to run or check as ubuntu', () => {
    expect(runAsUbuntu(doc)).toEqual([]);
  });

  it('runs every check that needs ubuntu through the Ubuntu_Form', () => {
    for (const cmd of ['curl -m 3', 'sudo -n true']) {
      const hits = lines.filter((l) => l.includes(cmd));
      expect(hits.length).toBeGreaterThan(0);
      for (const l of hits) expect(l).toContain(`${UBUNTU_FORM} `);
    }
  });
});

describe('ops/server/README.md one install path (Requirement 42)', () => {
  it('gives the clone, chown, chmod and cd commands in this order', () => {
    const at = [CLONE, CHOWN, CHMOD, CD_SRC].map((x) => doc.indexOf(x));
    expect(at.every((i) => i > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('gives the update line, then chown and chmod', () => {
    const pull = doc.indexOf(PULL);
    expect(pull).toBeGreaterThan(-1);
    const after = doc.slice(pull);
    expect(after.indexOf(CHOWN)).toBeGreaterThan(-1);
    expect(after.indexOf(CHMOD)).toBeGreaterThan(after.indexOf(CHOWN));
  });

  it('puts the commands as root before the script line', () => {
    const run = lines.findIndex((l) => /^sh \S*root-copy\.sh\b/.test(l));
    expect(run).toBeGreaterThan(-1);
    const head = lines.slice(0, run).join('\n');
    for (const x of ['sudo -s', CLONE, CHOWN, CHMOD, CD_SRC]) expect(head).toContain(x);
  });

  it('gives the reason in one sentence, and that dist/ is committed', () => {
    expect(doc).toContain('the scripts refuse any checkout that a user other than root can change');
    expect(doc).toContain('`dist/` is committed');
    expect(doc).toContain('no build runs as root');
  });

  it('says why a clone and not a copy', () => {
    expect(doc).toContain('A clone takes exactly what is published');
    expect(doc).toContain('including its `.git` config');
  });

  it('has no cp -a and no copy of a checkout', () => {
    expect(doc).not.toMatch(/\bcp\s+-[a-zA-Z]*[ar]/);
    expect(doc).not.toContain('from the root of the repository');
    expect(doc).not.toContain('from the root of this repository');
  });

  it('runs neither script from any folder but /opt/aavi-watch-src', () => {
    for (const m of doc.matchAll(/\bcd\s+(\S+)/g)) {
      expect(m[1].replace(/[`.,]+$/, '')).toBe('/opt/aavi-watch-src');
    }
    for (const l of lines.filter((x) => /(root-copy|install)\.sh\b/.test(x) && /^(sh|bash)\s/.test(x))) {
      expect(l).not.toMatch(/\/home\/|~\//);
    }
  });
});

describe('ops/server/README.md proof that waits (Requirement 51.6, 51.7, 51.9)', () => {
  const home = '/home/ubuntu';
  const sealed = `${home}/.aavi-watch-state/proof-sealed`;
  const homeProof = `${home}/proof-home`;
  const open = `${home}/.kiro/crew/apps/aavi-watch/data/proof-open`;
  const U = `${UBUNTU_FORM} `;
  const K = KIROCREW;
  const seven = [
    `${K} cron add aavi-sandbox-proof "sandbox proof" --every 3600 --command "touch ${sealed} ${homeProof} ${open}" --no-persistent-session --minimal-context`,
    `${K} cron pause <job_id>`,
    `${K} cron trigger <job_id>`,
    `for i in $(seq 30); do ${U}/usr/bin/test -e ${open} && break; sleep 2; done`,
    `${U}/usr/bin/ls -l ${sealed} ${homeProof} ${open}`,
    `${U}/usr/bin/rm -f ${open}`,
    `${K} cron remove <job_id>`,
  ];

  it('holds the seven lines in order', () => {
    const at = seven.map((x) => c.indexOf(x));
    expect(at.map((i) => i > -1)).toEqual(seven.map(() => true));
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('names the three touch paths', () => {
    const touch = c.match(/--command "touch ([^"]*)"/)?.[1].split(' ');
    expect(touch).toEqual([sealed, homeProof, open]);
  });

  it('has no ls, rm or test of a /home/ubuntu path outside the Ubuntu_Form', () => {
    for (const l of lines) {
      const bare = l.replace(new RegExp(`${UBUNTU_FORM.replace(/[/.]/g, '\\$&')}[^;&|]*`, 'g'), '');
      if (/\/home\/ubuntu/.test(bare)) expect(bare).not.toMatch(/(^|[\s;&|])(ls|rm|test)\s/);
    }
  });

  it('says what each step does and what to do when the proof fails', () => {
    for (const s of [
      'prints the new job\'s id after `Added job:`',
      'Crew still runs a paused job when it is triggered',
      'waits up to 60 seconds for the run, which writes `proof-open` last',
      'must report that `proof-sealed` and `proof-home` do not exist',
      'The run itself ends as failed, because `touch` exits non-zero when it cannot create a file',
      'the job did not run: read `cron list` and do not count the proof as passed',
      'the setting is not in force: remove the file with the same long form',
    ]) {
      expect(c, s).toContain(s);
    }
  });
});

describe('ops/server/README.md shared doc rules (Requirement 51.10)', () => {
  it('has no root command on a home path', () => {
    expect(rootCommandsOnHome(doc)).toEqual([]);
  });

  it('has no root script run outside /opt/aavi-watch-src', () => {
    expect(rootScriptRunsOutsideOpt(doc)).toEqual([]);
  });

  it('has no wording that says the home folder is writable', () => {
    expect(homeWritableWording(doc)).toEqual([]);
  });

  it('holds at least one line that runs a root script, so the folder check has a line', () => {
    const runs = lines.filter((l) => /^\s*(sh|bash)\s+\S*(install|root-copy)\.sh\b/.test(l));
    expect(runs.length).toBeGreaterThan(0);
  });
});

describe('ops/server/README.md the long form and three sentences (Requirement 56.1 to 56.4)', () => {
  const PREFIX = UBUNTU_FORM;
  const DEFINITION = `the long form: the prefix \`${PREFIX}\` followed by the full path of the program`;

  it('defines the long form once, at its first use', () => {
    const uses = [...doc.matchAll(/the long form/gi)].map((m) => m.index as number);
    expect(uses.length).toBeGreaterThan(1);
    expect(doc.split(DEFINITION).length - 1).toBe(1);
    expect(uses[0]).toBe(doc.indexOf(DEFINITION));
  });

  it('puts the full path of the program after every use of the prefix', () => {
    const bad = lines.filter((l) =>
      [...l.matchAll(new RegExp(`${PREFIX.replace(/[/.]/g, '\\$&')} (.)`, 'g'))].some((m) => m[1] !== '/'),
    );
    expect(bad).toEqual([]);
  });

  it('says why Crew commands run through the long form, in the words of line 168', () => {
    expect(doc).toContain(
      "Crew's config belongs to `ubuntu`, so run each Crew command below through the long form from your root shell.",
    );
  });

  it('says what the failing sudo check prints', () => {
    expect(doc).toContain('It must fail: sudo prints `sudo: a password is required` and exits 1.');
  });

  it('does not tell the owner to keep other keys, and keeps the rest of that paragraph', () => {
    expect(doc).not.toContain('Keep any other keys already in the config.');
    expect(doc).toContain(
      'The list of exceptions does not hold `~/.kiro/crew`. Crew refuses an exception that holds its own guards.',
    );
  });
});

describe('ops/server/README.md writing rules', () => {
  it('holds no em-dash and no banned word', () => {
    expect(doc).not.toContain('\u2014');
    expect(doc).not.toMatch(
      /\b(delve|seamless|robust|leverage|cutting-edge|empower|unlock|revolutionize|game-changer)\w*/i,
    );
  });
});
