import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import { protokolMonitor } from './src/infrastructure/protokol-monitor';

const privateFiles = ['**/data/*.sqlite*', '**/.local/**'];

export default defineConfig({
  integrations: [preact()],
  server: { host: true, port: 4325, allowedHosts: ['macstudio.local', 'macstudio-2.local'] },
  vite: {
    plugins: protokolMonitor(),
    server: {
      strictPort: true,
      watch: { ignored: privateFiles },
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', ...privateFiles]
      },
      proxy: process.env.PUBLIC_PRODJ_OSC_ONLY === 'true' ? {} : { '/events': { target: 'ws://127.0.0.1:8787', ws: true } }
    }
  },
  output: 'static'
});
