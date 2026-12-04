// The script calls its tools by absolute path, so a test cannot put a fake first on PATH.
// It runs a copy in which each absolute tool path points at a fake in a temporary folder.
export const CURL = "/usr/bin/curl";
export const PYTHON = "/usr/bin/python3";
export const KIROCREW = "/home/ubuntu/.kiro/crew-venv-current/bin/kirocrew";

const fwd = (p: string) => p.replace(/\\/g, "/");

export function pointToolsAt(scriptText: string, fakeDir: string): string {
  const dir = fwd(fakeDir);
  return scriptText
    .split(CURL)
    .join(`${dir}/curl`)
    .split(PYTHON)
    .join(`${dir}/python3`)
    .split(KIROCREW)
    .join(`${dir}/kirocrew`);
}

// PATH for the process that starts the shell: no fake directory on it.
export function baseEnvPath(shDir: string): string {
  return process.platform === "win32" ? shDir : (process.env.PATH ?? "/usr/bin:/bin");
}
