import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const TOKEN_PATH = '/run/aavi-bot/token';
export const REPO = 'ramakrishnanhulk20/aavi';
export const BASE = 'main';
export const MAX_BODY_CHARS = 60000;
export const MAX_TITLE_CHARS = 256;
// No m flag, so $ matches only at the very end of the string.
export const HEAD_PATTERN = /^crew\/(onboard|fix)-[a-z][a-z0-9]{0,31}$/;

const PR_URL_PREFIX = `https://github.com/${REPO}/pull/`;

// A thrown value is never printed, so a failure can only carry one of these words.
class OpenPrFailure extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind;
  }
}

async function guard(kind, fn) {
  try {
    return await fn();
  } catch {
    throw new OpenPrFailure(kind);
  }
}

function headers(token, extra = {}) {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'aavi-bot-open-pr',
    'x-github-api-version': '2022-11-28',
    ...extra,
  };
}

// The newline test is separate from the pattern so a future edit to the pattern cannot let one through.
function validHead(head) {
  return typeof head === 'string' && !/[\r\n]/.test(head) && HEAD_PATTERN.test(head);
}

// GitHub lists at most 300 files in a compare response, so a count at that size may be cut off and cannot be trusted.
const COMPARE_FILE_LIMIT = 300;

// The key comes from the validated head, never from the request, so a caller cannot widen the allowed paths.
async function checkScope(head, token, deps) {
  const [, action, key] = /^crew\/(onboard|fix)-(.+)$/.exec(head);
  const spec = `packages/sources/sources/${key}.json`;
  const fixtures = `packages/sources/test/fixtures/${key}/`;

  // Each segment is encoded on its own so the slash in the branch name stays a slash.
  const path = `${encodeURIComponent(BASE)}...${head.split('/').map(encodeURIComponent).join('/')}`;
  const res = await guard('request-failed', () =>
    deps.get(`https://api.github.com/repos/${REPO}/compare/${path}`, { headers: headers(token) }),
  );
  if (!res || res.status !== 200) throw new OpenPrFailure('request-failed');
  const compare = await guard('request-failed', () => JSON.parse(res.text));
  const files = compare?.files;
  if (!Array.isArray(files) || files.length >= COMPARE_FILE_LIMIT) throw new OpenPrFailure('request-failed');
  for (const f of files) {
    if (!f || typeof f.filename !== 'string') throw new OpenPrFailure('request-failed');
    if (f.previous_filename !== undefined && typeof f.previous_filename !== 'string') {
      throw new OpenPrFailure('request-failed');
    }
  }

  const specEntry = files.find((f) => f.filename === spec);
  if (action === 'fix' ? !specEntry : !specEntry || specEntry.status !== 'added') {
    throw new OpenPrFailure('no-spec-change');
  }

  const inScope = (name) => name === spec || name.startsWith(fixtures);
  for (const f of files) {
    if (!inScope(f.filename) || (f.previous_filename !== undefined && !inScope(f.previous_filename))) {
      throw new OpenPrFailure('out-of-scope');
    }
  }
}

export async function openPr({ base = BASE, head, title, bodyPath }, deps) {
  try {
    if (base !== BASE) throw new OpenPrFailure('bad-base');
    if (!validHead(head)) throw new OpenPrFailure('bad-head');
    if (typeof title !== 'string' || title.trim() === '' || title.length > MAX_TITLE_CHARS || /[\r\n]/.test(title)) {
      throw new OpenPrFailure('bad-title');
    }
    if (typeof bodyPath !== 'string' || bodyPath === '') throw new OpenPrFailure('body-unreadable');

    const body = await guard('body-unreadable', async () => String(await deps.readFile(bodyPath, 'utf8')));
    if (body.length > MAX_BODY_CHARS) throw new OpenPrFailure('body-too-long');

    const token = await guard('token-unreadable', async () => String(await deps.readFile(TOKEN_PATH, 'utf8')).trim());
    if (token === '') throw new OpenPrFailure('token-unreadable');

    // The owner prefix is required by the pulls filter, and the bot pushes to this same repository.
    const owner = REPO.split('/')[0];
    const listUrl = `https://api.github.com/repos/${REPO}/pulls?state=open&per_page=1&head=${encodeURIComponent(`${owner}:${head}`)}`;
    const listed = await guard('request-failed', () => deps.get(listUrl, { headers: headers(token) }));
    if (!listed || listed.status !== 200) throw new OpenPrFailure('request-failed');
    const open = await guard('bad-response', () => JSON.parse(listed.text));
    if (!Array.isArray(open)) throw new OpenPrFailure('bad-response');
    if (open.length > 0) throw new OpenPrFailure('already-open');

    await checkScope(head, token, deps);

    const created = await guard('request-failed', () =>
      deps.post(`https://api.github.com/repos/${REPO}/pulls`, {
        headers: headers(token, { 'content-type': 'application/json' }),
        body: JSON.stringify({ title, head, base, body }),
      }),
    );
    if (!created || created.status !== 201) throw new OpenPrFailure('request-failed');

    const parsed = await guard('bad-response', () => JSON.parse(created.text));
    const url = parsed?.html_url;
    if (typeof url !== 'string' || !url.startsWith(PR_URL_PREFIX) || /\s/.test(url)) {
      throw new OpenPrFailure('bad-response');
    }
    deps.out(url);
    return 0;
  } catch (error) {
    const kind = error instanceof OpenPrFailure ? error.kind : 'unexpected';
    deps.out(`open-pr: fail ${kind}`);
    return 1;
  }
}

export const realDeps = {
  readFile,
  out: (line) => process.stdout.write(`${line}\n`),
  async get(url, { headers: h }) {
    const response = await fetch(url, { method: 'GET', headers: h, signal: AbortSignal.timeout(30_000) });
    return { status: response.status, text: await response.text() };
  },
  async post(url, { headers: h, body }) {
    const response = await fetch(url, { method: 'POST', headers: h, body, signal: AbortSignal.timeout(30_000) });
    return { status: response.status, text: await response.text() };
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [head, title, bodyPath] = process.argv.slice(2);
  process.exitCode = await openPr({ head, title, bodyPath }, realDeps);
}
