import { createSign } from 'node:crypto';
import { readFile, writeFile, chmod, chown, rename, unlink, lstat, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const KEY_PATH = '/etc/aavi-bot/app.pem';
export const CONFIG_PATH = '/etc/aavi-bot/app.json';
export const GROUP_PATH = '/etc/group';
export const TOKEN_DIR = '/run/aavi-bot';
export const TOKEN_PATH = `${TOKEN_DIR}/token`;
export const EXPIRES_PATH = `${TOKEN_DIR}/token.expires`;
export const DIR_MODE = 0o750;
export const TOKEN_MODE = 0o640;
export const REQUEST_BODY = Object.freeze({
  repositories: ['aavi'],
  permissions: { contents: 'write', pull_requests: 'write' },
});

// A thrown value is never printed, so a failure can only carry one of these words.
class MintFailure extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind;
  }
}

const b64url = (input) => Buffer.from(input).toString('base64url');

// iat is 60 seconds back to absorb clock skew against GitHub. exp stays under the 10 minute cap.
export function signJwt(pem, appId, nowMs) {
  const now = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: appId }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${claims}`);
  return `${head}.${claims}.${signer.sign(pem).toString('base64url')}`;
}

async function guard(kind, fn) {
  try {
    return await fn();
  } catch {
    throw new MintFailure(kind);
  }
}

async function groupId(deps, name) {
  const text = await deps.readFile(GROUP_PATH, 'utf8');
  for (const line of String(text).split('\n')) {
    const [group, , gid] = line.split(':');
    if (group === name && /^\d+$/.test(gid ?? '')) return Number(gid);
  }
  throw new Error('no group');
}

// The folder is only trusted when it is a real directory that nobody but root can change.
// The agent owns /home/ubuntu, so a folder it could rename or write into would let it plant a link.
async function checkDir(deps, dir, gid) {
  const uid = deps.rootUid ?? 0;
  const info = await deps.lstat(dir);
  const ok =
    info.isDirectory() && !info.isSymbolicLink() && info.uid === uid && info.gid === gid && (info.mode & 0o022) === 0;
  if (!ok) throw new Error('unsafe folder');
}

async function ensureDir(deps, dir, gid) {
  try {
    await deps.lstat(dir);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    await deps.mkdir(dir, { mode: DIR_MODE });
    await deps.chmod(dir, DIR_MODE);
    await deps.chown(dir, deps.rootUid ?? 0, gid);
  }
  await checkDir(deps, dir, gid);
}

// Temp file in the same directory, then rename, so a reader never sees a half-written pass.
// Flag "wx" fails when anything, a link included, sits at the temp name. The explicit chmod
// covers a umask that would narrow the mode given at creation.
async function writeAtomic(deps, dir, name, data, gid) {
  const path = `${dir}/${name}`;
  const temp = `${path}.tmp`;
  await checkDir(deps, dir, gid);
  await Promise.resolve(deps.unlink(temp)).catch(() => {});
  try {
    await deps.writeFile(temp, data, { mode: TOKEN_MODE, flag: 'wx' });
    await deps.chmod(temp, TOKEN_MODE);
    await deps.chown(temp, deps.rootUid ?? 0, gid);
    await deps.rename(temp, path);
  } catch (error) {
    await Promise.resolve(deps.unlink(temp)).catch(() => {});
    throw error;
  }
}

export async function mint(deps) {
  try {
    const pem = await guard('read-failed', () => deps.readFile(KEY_PATH, 'utf8'));
    const config = await guard('read-failed', async () => JSON.parse(await deps.readFile(CONFIG_PATH, 'utf8')));
    const appId = String(config?.appId ?? '');
    const installationId = String(config?.installationId ?? '');
    if (!/^\d{1,20}$/.test(appId) || !/^\d{1,20}$/.test(installationId)) throw new MintFailure('bad-config');

    const jwt = await guard('sign-failed', () => signJwt(pem, appId, deps.now()));
    const reply = await guard('request-failed', () =>
      deps.post(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
        headers: {
          authorization: `Bearer ${jwt}`,
          accept: 'application/vnd.github+json',
          'content-type': 'application/json',
          'user-agent': 'aavi-bot-mint',
          'x-github-api-version': '2022-11-28',
        },
        body: JSON.stringify(REQUEST_BODY),
      }),
    );
    if (!reply || reply.status !== 201) throw new MintFailure('request-failed');

    const parsed = await guard('bad-response', () => JSON.parse(reply.text));
    const token = parsed?.token;
    const expiresAt = parsed?.expires_at;
    if (typeof token !== 'string' || token === '' || typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))) {
      throw new MintFailure('bad-response');
    }

    await guard('write-failed', async () => {
      const gid = await groupId(deps, 'ubuntu');
      const dir = deps.dir ?? TOKEN_DIR;
      await ensureDir(deps, dir, gid);
      await writeAtomic(deps, dir, 'token', token, gid);
      await writeAtomic(deps, dir, 'token.expires', expiresAt, gid);
    });
    deps.out('mint-token: ok');
    return 0;
  } catch (error) {
    const kind = error instanceof MintFailure ? error.kind : 'unexpected';
    deps.out(`mint-token: fail ${kind}`);
    return 1;
  }
}

export const realDeps = {
  readFile,
  writeFile,
  chmod,
  chown,
  rename,
  unlink,
  lstat,
  mkdir,
  now: () => Date.now(),
  out: (line) => process.stdout.write(`${line}\n`),
  async post(url, { headers, body }) {
    const response = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(30_000) });
    return { status: response.status, text: await response.text() };
  },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await mint(realDeps);
}
