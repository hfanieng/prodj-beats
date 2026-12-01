import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import { djayOscRecorder } from './scripts/record-djay-osc.mjs';
import { protokolMonitor } from './src/infrastructure/protokol-monitor';

export default defineConfig({
  integrations: [preact()],
  server: { host: true, port: 4325, allowedHosts: ['macstudio.local'] },
  vite: {
    plugins: [protokolMonitor(), djayOscRecorder()],
    server: {
      strictPort: true,
      watch: { ignored: ['**/.local/djay-osc.ndjson'] },
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.local/djay-osc.ndjson']
      },
      proxy: { '/events': { target: 'ws://127.0.0.1:8787', ws: true } }
    }
  },
  output: 'static'
});
