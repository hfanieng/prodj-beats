import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { LightingDatabase } from './lighting-database';
import { CachedEventSource } from '../application/cached-event-source';
import { z } from 'zod';
import { phraseSchema } from '../domain/events';
import type { Plugin } from 'vite';
import { loadEnv } from 'vite';
import { assessInput, ObservedInput, type InputOverview } from '../application/input-status';
import { LightingMonitor } from '../application/lighting-monitor';
import { DmxControl } from '../application/dmx-control';
import { handleDmxControl } from './dmx-control-api';
import { LightingOutput } from './lighting-output';
import { ArtNetDiscovery } from './art-net-discovery';
import { WebSocketEventSource } from './event-sources';
import { LightingStatusStream } from './lighting-status-stream';
import { DjayOscEventSource } from './djay-osc-source';
import { liveInputConfig } from '../domain/live-input';
import { djayOscRecorder } from '../../scripts/record-djay-osc.mjs';

/** One development sender; hardware is opt-in. Uses the existing HTTP server. */
export function protokolMonitor(): Plugin[] {
  let monitor: LightingMonitor | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let env: Record<string, string | undefined> = {};
  const stream = new LightingStatusStream();
  const inputs = new LightingStatusStream<InputOverview>();
  let passive: ObservedInput | undefined;
  let discovery: ArtNetDiscovery | undefined;
  let listening = false;
  let osc: DjayOscEventSource | undefined;
  const oscClients = new Set<() => void>();
  const monitorPlugin: Plugin = {
    name: 'prodj-protokol-monitor',
    apply: 'serve',
    configResolved(config) { env = { ...loadEnv(config.mode, config.envDir, ''), ...process.env }; },
    async configureServer(server) {
      const input = liveInputConfig(env);
      const source = osc = new DjayOscEventSource(input.leader);
      server.config.logger.info(`[Lighting] Art-Net input: ${input.source} · djay lead deck: ${input.leader ?? 'unset'}`);
      server.middlewares.use('/api/djay-osc/events', (request, response) => {
        if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
        response.flushHeaders();
        const send = (payload: object) => {
          if (!response.writableEnded && !response.write(`data: ${JSON.stringify(payload)}\n\n`)) response.end();
        };
        const unsubscribe = source.subscribe({ event: event => send({ event }), status: status => send({ status }), error: () => response.end() });
        const close = () => { unsubscribe(); oscClients.delete(close); response.end(); };
        oscClients.add(close);
        response.once('close', close);
      });
      const cachePath = resolve(server.config.root, 'data/lighting.sqlite');
      let cache: LightingDatabase | undefined;
      try { if (existsSync(cachePath)) cache = new LightingDatabase(cachePath, true); }
      catch { server.config.logger.warn('[Lighting cache] Unavailable; using player banks'); }
      const lookupSchema = z.object({ title: z.string().min(1), artist: z.string().min(1),
        durationMs: z.number().int().nonnegative(), phrases: z.array(phraseSchema).min(1).max(10000) });
      server.middlewares.use('/api/lighting-cache', (request, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        if (request.method !== 'POST') { response.statusCode = 405; response.end(); return; }
        let body = '';
        request.on('data', chunk => {
          body += chunk;
          if (body.length > 1024 * 1024) { response.statusCode = 413; response.end(); request.destroy(); }
        });
        request.on('end', () => {
          if (response.writableEnded) return;
          try {
            const identity = lookupSchema.parse(JSON.parse(body));
            response.end(JSON.stringify(cache?.resolveBank(identity) ?? null));
          } catch { response.statusCode = 400; response.end('null'); }
        });
      });
      server.httpServer?.once('close', () => cache?.close());
      const sink = await LightingOutput.open(env);
      const control = new DmxControl();
      const lightingStatus = (now = Date.now()) => ({
        ...sink.status(), dmx: { control: control.snapshot(), loopback: sink.monitorStatus() },
        djayInput: source.lightingInput(now)
      });
      server.middlewares.use('/api/lighting-output', (request, response) => {
        const path = request.url?.split('?')[0];
        if (path === '/control') { void handleDmxControl(request, response, control); return; }
        if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
        if (path === '/events') { stream.connect(response, lightingStatus()); return; }
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify(lightingStatus()));
      });
      const bridge = new CachedEventSource(new WebSocketEventSource('ws://127.0.0.1:8787/events'), async identity => cache?.resolveBank(identity) ?? null);
      const sendOsc = input.source === 'djay-osc';
      monitor = new LightingMonitor(sendOsc ? source : bridge, sink, undefined, control);
      passive = new ObservedInput(sendOsc ? bridge : source);
      const linkInput = sendOsc ? passive : monitor.input;
      const oscInput = sendOsc ? monitor.input : passive;
      discovery = new ArtNetDiscovery(env.ARTNET_LOCAL_ADDRESS?.trim() ?? '', message => server.config.logger.warn(message));
      let viewers = 0;
      const overview = (now: number): InputOverview => {
        const { state, device, address, universe, lastSentMs } = sink.status();
        const { mode, blackout } = control.snapshot();
        return {
          sender: input.source, control: { mode, blackout }, output: state, leader: input.leader,
          target: { device, address, universe, recent: lastSentMs !== null && now - lastSentMs <= 5000 },
          discovery: viewers ? discovery?.status(now) ?? null : null,
          inputs: {
            'prodj-link': assessInput(linkInput, now),
            'djay-osc': assessInput(oscInput, now, {
              leader: input.leader, listening, hasTransport: player => source.hasTransport(player, now)
            })
          }
        };
      };
      server.middlewares.use('/api/inputs/events', (request, response) => {
        if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
        if (new URL(request.url ?? '/', 'http://localhost').searchParams.get('discover') === '1') {
          viewers++;
          response.once('close', () => { viewers--; });
        }
        inputs.connect(response, overview(Date.now()));
      });
      let nextOverview = 0;
      const reported = new Set<string>();
      timer = setInterval(() => {
        const now = Date.now();
        osc?.expire(now);
        if (now >= nextOverview) {
          inputs.publish(overview(now));
          nextOverview = now + 250;
        }
        stream.publish(lightingStatus(now));
        void monitor?.tick().catch(error => {
          const errors = error instanceof AggregateError ? error.errors : [error];
          for (const failure of errors) {
            const message = failure instanceof Error ? failure.message : String(failure);
            if (reported.has(message)) continue;
            reported.add(message);
            server.config.logger.error(message);
          }
        });
      }, 1000 / 30);
      server.config.logger.info('[Protokol] Loopback 127.0.0.1:6454 · Universe 0 · L1–R4 · channels 1–64');
      const hardware = sink.status();
      server.config.logger.info(`[Showtec] ${hardware.state} · ${hardware.address ?? 'no address'} · Universe 1${hardware.error ? ` · ${hardware.error}` : ''}`);
    },
    async closeBundle() {
      clearInterval(timer);
      discovery?.close();
      for (const close of oscClients) close();
      osc?.disconnect();
      passive?.close();
      inputs.close();
      stream.close();
      await monitor?.close();
    }
  };
  return [monitorPlugin, djayOscRecorder({
    onListening: active => { listening = active; if (!active) osc?.disconnect(); },
    onPacket: (messages, ms, restoredTracks) => osc?.accept(messages, ms, restoredTracks),
    mirrorPort: () => env.PRODJ_DJAY_OSC_MIRROR === 'true' ? 10001 : undefined
  }) as Plugin];
}
