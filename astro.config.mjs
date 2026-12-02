import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import { djayOscRecorder } from './scripts/record-djay-osc.mjs';
import { protokolMonitor } from './src/infrastructure/protokol-monitor';

const oscLocalFiles = ['**/.local/djay-osc.ndjson', '**/.local/djay-osc-tracks.json*'];

export default defineConfig({
  integrations: [preact()],
  server: { host: true, port: 4325, allowedHosts: ['macstudio.local'] },
  vite: {
    plugins: [protokolMonitor(), djayOscRecorder()],
    server: {
      strictPort: true,
      watch: { ignored: oscLocalFiles },
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', ...oscLocalFiles]
      },
      proxy: { '/events': { target: 'ws://127.0.0.1:8787', ws: true } }
    }
  },
  output: 'static'
});
