import { createClient } from './client.js';
import type { ClientConfig } from './credential.js';
import { runPush } from './push.js';
import type { DbClient } from './store.js';

const write = (line: string): void => {
  process.stdout.write(line + '\n');
};

// Node would print a stack for these. The line below is all the journal may hold.
function die(): void {
  write('census-push: fail unexpected');
  process.exit(1);
}
process.on('uncaughtException', die);
process.on('unhandledRejection', die);

async function realConnect(config: ClientConfig): Promise<DbClient> {
  const client = createClient(config);
  await client.connect();
  return client;
}

try {
  process.exitCode = await runPush({
    argv: process.argv.slice(2),
    env: process.env,
    out: write,
    connect: realConnect,
  });
} catch {
  write('census-push: fail unexpected');
  process.exitCode = 1;
}
