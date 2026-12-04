// Covers the passages the top-level README.md must hold for 0.6.0.
// Does not cover whether the prose reads well.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  homeWritableWording,
  rootCommandsOnHome,
  rootScriptRunsOutsideOpt,
  runAsUbuntu,
} from './helpers/docRules.js';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

describe('README.md', () => {
  it.each([
    ['version', 'version 0.6.0'],
    ['minimum Crew version', 'Kiro Crew 0.13.1 or newer'],
    ['ten sources', 'ten sources'],
    ['Lease heading', '### The Lease'],
    ['Lease plain words', 'a small file called the Lease'],
    ['Lease expiry', 'runs out 65 minutes after it starts'],
    ['End_Line heading', '### The End_Line'],
    ['End_Line plain words', 'adds one line to the run counter'],
    ['Server hardening heading', '## Server hardening'],
    ['link to server readme', '(ops/server/README.md)'],
  ])('states the %s', (_name, phrase) => {
    expect(readme).toContain(phrase);
  });

  it('says the End_Line status can be the previous run\'s value', () => {
    expect(readme).toContain("The status in an End_Line can be the previous run's value");
    expect(readme).toContain('the outcome of a fix run is its pull request');
  });

  it('does not call the End_Line status the final status', () => {
    expect(readme).not.toMatch(/final status/i);
    expect(readme).toContain("the previous run's value");
  });

  it('tells the owner the exact start command and no login shell', () => {
    expect(readme).toContain(
      'sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin /bin/sh scripts/onboard.sh',
    );
    expect(readme).not.toMatch(/sudo\s+-i\b|sudo\s+su\b|\bsu\s+-|--login|bash\s+-l/);
  });

  const lines = readme.split('\n');
  const ubuntuForm = 'sudo -u ubuntu -H env -i HOME=/home/ubuntu PATH=/usr/bin:/bin';

  it('tells the owner to work as root with sudo -s', () => {
    expect(lines.some((l) => /^\s*sudo -s\s*$/.test(l))).toBe(true);
  });

  it('changes to the app folder, then starts the Onboard_Script in the Ubuntu_Form', () => {
    const cd = lines.findIndex((l) => /^\s*cd \/home\/ubuntu\/\.kiro\/crew\/apps\/aavi-watch\s*$/.test(l));
    const start = lines.findIndex((l) =>
      /^\s*sudo -u ubuntu -H env -i HOME=\/home\/ubuntu PATH=\/usr\/bin:\/bin \/bin\/sh scripts\/onboard\.sh FIX <key>\s*$/.test(l),
    );
    expect(cd).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(cd);
    expect(lines[start]).toContain(ubuntuForm);
  });

  it('holds no versioned venv path', () => {
    expect(readme).not.toMatch(/crew-venv-\d/);
  });

  it('holds the run-as line before step 2 of the install steps', () => {
    const added =
      'Run these as the user Kiro Crew runs as. If that user cannot log in, use the long form in ops/README.md.';
    const at = lines.findIndex((l) => l.includes(added));
    const step2 = lines.findIndex((l) => /^2\. /.test(l));
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(step2);
  });

  it('keeps the bare kirocrew command in the general install steps', () => {
    expect(readme).toMatch(/^\d\. Run `kirocrew app install <folder>`/m);
    expect(readme).toMatch(/^\d\. Run `kirocrew cron list`/m);
  });

  it('holds no "Run as `ubuntu`" line, in any wording', () => {
    expect(runAsUbuntu(readme)).toEqual([]);
  });

  it('runs neither root script from a folder other than /opt/aavi-watch-src', () => {
    expect(rootScriptRunsOutsideOpt(readme)).toEqual([]);
  });

  it('holds no command that runs as root on the home of ubuntu', () => {
    expect(rootCommandsOnHome(readme)).toEqual([]);
  });

  it('holds no "Run as `ubuntu`" line in scripts/onboard.sh', () => {
    const onboard = readFileSync(new URL('../scripts/onboard.sh', import.meta.url), 'utf8');
    expect(runAsUbuntu(onboard)).toEqual([]);
  });

  it('does not say the Sandbox can write the home folder, in README.md or scripts/onboard.sh', () => {
    const onboard = readFileSync(new URL('../scripts/onboard.sh', import.meta.url), 'utf8');
    expect(homeWritableWording(readme)).toEqual([]);
    expect(homeWritableWording(onboard)).toEqual([]);
  });

  it('gives the login shell reason and the onboard comment in the exact words', () => {
    const onboard = readFileSync(new URL('../scripts/onboard.sh', import.meta.url), 'utf8');
    expect(readme).toContain(
      'Do not start it through a login shell. A login shell runs start-up files from the home folder, and the script must start with only the settings on its command line.',
    );
    expect(onboard).toContain(
      [
        "# Runs as ubuntu outside the Sandbox. The Sandbox can write a few folders under ubuntu's home,",
        '# the exceptions in ops/server/README.md section c. So the tools are named by absolute path,',
        '# PATH is fixed first, curl is told to read no .curlrc, and no file under the home is read as a setting.',
      ].join('\n'),
    );
  });

  it('says an End_Line counts toward the three runs a day, by the day of its start time', () => {
    expect(readme).not.toContain('The End_Line does not count toward the three runs a day.');
    expect(readme).toContain(
      "The End_Line counts toward the three runs a day, on the UTC day of the run's start time, and a run with several records counts once.",
    );
  });

  it('no longer mentions Crew 0.12.2', () => {
    expect(readme).not.toContain('0.12.2');
  });

  it('no longer says the App counts Detroit only', () => {
    expect(readme).not.toMatch(/Detroit/i);
  });

  it('holds no em-dash', () => {
    expect(readme).not.toContain('\u2014');
  });
});
