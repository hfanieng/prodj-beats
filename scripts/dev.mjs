import { spawn } from 'node:child_process';
import { dev } from 'astro';
import { prepareBridgeCommand, root } from './bridge-command.mjs';
import { runDevelopment } from './dev-lifecycle.mjs';

try {
  if (process.argv.length > 2) throw new Error('Use npm run dev without arguments. Stop both services with Ctrl+C.');
  const receiver = process.env.PRODJ_LINK_RECEIVER ?? 'java';
  if (receiver !== 'java' && receiver !== 'typescript') throw new Error('PRODJ_LINK_RECEIVER must be java or typescript.');
  if (receiver === 'typescript' && !process.env.PRODJ_LINK_INTERFACE?.trim()) {
    throw new Error('Set PRODJ_LINK_INTERFACE to the Ethernet interface connected to the XDJ-XZ.');
  }
  const command = receiver === 'typescript'
    ? [process.execPath, '--import', 'tsx', 'scripts/prodj-link-receiver.ts']
    : ['java', ...prepareBridgeCommand(['--changes-only'])];
  process.exitCode = await runDevelopment({
    // The Astro API stays in the foreground, including when invoked by an agent.
    startWeb: () => dev({ root }),
    startBridge: () => spawn(command[0], command.slice(1), { cwd: root, stdio: 'inherit' })
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
