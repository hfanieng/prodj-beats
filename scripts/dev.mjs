import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dev } from 'astro';
import { runDevelopment } from './dev-lifecycle.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

try {
  if (process.argv.length > 2) throw new Error('Use npm run dev without arguments. Stop both services with Ctrl+C.');
  process.exitCode = await runDevelopment({
    // The Astro API stays in the foreground, including when invoked by an agent.
    startWeb: () => dev({ root }),
    startBridge: () => spawn(process.execPath, ['--import', 'tsx', 'scripts/prodj-link-receiver.ts'], {
      cwd: root, stdio: 'inherit'
    })
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
