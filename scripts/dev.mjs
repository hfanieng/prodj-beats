import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dev } from 'astro';
import { developmentOptions, runDevelopment } from './dev-lifecycle.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

try {
  const { oscOnly } = developmentOptions(process.argv.slice(2));
  process.env.PUBLIC_PRODJ_OSC_ONLY = String(oscOnly);
  if (oscOnly) process.env.PUBLIC_PRODJ_LIVE_SOURCE = 'djay-osc';
  process.exitCode = await runDevelopment({
    oscOnly,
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
