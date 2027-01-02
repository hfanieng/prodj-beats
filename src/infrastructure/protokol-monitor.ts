import { readArtNetPreferences, saveArtNetPreferences } from './art-net-preferences';
import { ipadOverview } from '../application/ipad-monitor';
import { sessionLogger } from './prodj-session-log';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { openPlaybackLibrary } from './library/playback';
import { handleLibraryCatalog } from './library/catalog';
import { libraryLyricsRefresh } from './library/lyrics-refresh';
import { LightingDatabase } from './lighting-database';
import { CachedEventSource } from '../application/cached-event-source';
import { z } from 'zod';
import { phraseSchema, trackEventSchema, type TrackEvent } from '../domain/events';
import type { Plugin, ResolvedConfig } from 'vite';
import { loadEnv } from 'vite';
import { assessInput, deviceLogLabel, linkLogLine, ObservedInput, type InputOverview } from '../application/input-status';
import { OscSenders } from '../application/osc-senders';
import type { SessionSnapshot } from '../application/session';
import { LightingMonitor } from '../application/lighting-monitor';
import { DmxControl } from '../application/dmx-control';
import { handleDmxControl, handleJsonCommand } from './dmx-control-api';
import { connectionCommandSchema } from '../domain/connection-command';
import { interfaceForPeer, localIPv4 } from './local-ipv4';
import { TwinklyOutput } from './twinkly-output';
import { configuredShowtecTarget, isArtNetUnicastAddress, LightingOutput, type NetworkTarget } from './lighting-output';
import { RigPatchStore } from './rig-patch-store';
import { ApeLights } from './ape-lights';
import { ConnectionsProbe } from './connections-probe';
import { openRbDmx1, probeRbDmx1, type RbAuthorization } from './rb-dmx1-hid';
import { readRbDmx1 } from './rb-dmx1';
import { readApeConnect } from './ape-connect';
import { artNetTargets } from '../domain/art-net-discovery';
import { ArtNetDiscovery } from './art-net-discovery';
import { WebSocketEventSource } from './event-sources';
import { previewTimeoutMs } from '../application/lighting-preview';
import { LightingStatusStream } from './lighting-status-stream';
import { DjayOscEventSource } from './djay-osc-source';
import { handleLyricsMatch, matchPlaybackCachedLyrics, resolveLocalLyrics } from './lyrics-match';
import { oscLrclibLog, resolveOscLrclibId } from './osc-lrclib-log';
import { artworkUpdates } from './artwork-stream';
import type { TrackIdentity } from '../domain/lrc-match';
import { readOscTrackQuery } from './osc-track-query';
import { matchLocalSylt, readLocalLrc } from './local-lrc';
import { liveInputConfig } from '../domain/live-input';
import { DJAY_OSC_PORT, djayOscRecorder } from '../../scripts/record-djay-osc.mjs';

/** One development sender using the existing HTTP server. */
export function protokolMonitor(authorize?: RbAuthorization): Plugin[] {
  let env: Record<string, string | undefined> = {};
  const stopByConfig = new WeakMap<ResolvedConfig, () => Promise<void>>();
  let listening = false;
  let osc: DjayOscEventSource | undefined;
  const oscSenders = new OscSenders();
  function resetOscOnSenderChange(previous: string | null) {
    if (previous !== oscSenders.selected && previous !== null) osc?.disconnect(liveInputConfig(env).leader);
  }
  let oscInterfaces = localIPv4();
  const oscEndpoints = () => ['127.0.0.1', ...new Set(oscInterfaces.map(({info}) => info.address))]
    .map(address => `${address}:${DJAY_OSC_PORT}`);
  const monitorPlugin: Plugin = {
    name: 'prodj-protokol-monitor',
    apply: 'serve',
    configResolved(config) { env = { ...loadEnv(config.mode, config.envDir, ''), ...process.env }; },
    async configureServer(server) {
      const stream = new LightingStatusStream();
      const inputs = new LightingStatusStream<InputOverview>();
      const tablet = new LightingStatusStream<ReturnType<typeof ipadOverview>>();
      const apeLights = new ApeLights();
      const oscClients = new Set<() => void>();
      const input = liveInputConfig(env);
      let library: ReturnType<typeof openPlaybackLibrary> | undefined;
      const source = osc = new DjayOscEventSource(input.leader, identity => library?.identifyOsc(identity));
      const root = server.config.root;
      const readLyricsDirectory = () => readLocalLrc(env, root);
      const readEmbeddedLyrics = (track: TrackIdentity) => matchLocalSylt(track, env, root, () => {
        if (track.title && track.artist && track.duration) {
          return library?.findLyricsAudio(track.title, track.artist, track.duration, track.album?.trim() || null);
        }
      });
      const readCachedLyrics = (track: TrackIdentity) =>
        matchPlaybackCachedLyrics(resolve(root, '.local/lyrics.sqlite'), track, library?.findLinkedLyricsTrack);
      const readCover = (track: TrackEvent['payload']) => library?.findTrackArtwork(track) ?? null;
      server.config.logger.info(`[Lighting] Art-Net input: ${input.source} · djay lead deck: ${input.leader ?? 'auto'}`);
      server.middlewares.use('/api/djay-osc/events', (request, response) => {
        if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
        response.flushHeaders();
        const withArtwork = new URLSearchParams(request.url?.split('?')[1]).get('view') === 'artwork';
        const send = (payload: object) => {
          if (response.writableEnded || response.destroyed) return;
          // A single cover can exceed the stream's high-water mark. Bound queued output
          // for a stalled client while allowing the cover to drain on a healthy connection.
          if (withArtwork && response.writableLength > 1024 * 1024) { response.destroy(); return; }
          if (!response.write(`data: ${JSON.stringify(payload)}\n\n`) && !withArtwork) response.end();
        };
        const artwork = withArtwork ? artworkUpdates(update => send({ artwork: update }), readCover,
          track => resolveLocalLyrics(() => track.source ? source.trackFor(track.player, track.source.id) : undefined,
            readLyricsDirectory, library?.findLyricsArtist, readEmbeddedLyrics, readCachedLyrics)) : undefined;
        const unsubscribe = source.subscribe({
          event(event) {
            send({ event });
            if (artwork && event && typeof event === 'object' && 'type' in event && event.type === 'track') {
              const track = trackEventSchema.safeParse(event);
              if (track.success) artwork.track(track.data);
            }
          },
          status(status) {
            if (status !== 'live') artwork?.clear();
            send({ status });
          },
          error: () => response.end(),
        });
        const close = () => { unsubscribe(); artwork?.clear(); oscClients.delete(close); response.end(); };
        oscClients.add(close);
        response.once('close', close);
      });
      server.middlewares.use('/api/lyrics/match', (request, response) => {
        void handleLyricsMatch(request, response, source, readLyricsDirectory, library?.findLyricsArtist,
          readEmbeddedLyrics, readCachedLyrics);
      });
      server.middlewares.use('/api/artwork/track', (request, response) => {
        response.setHeader('Cache-Control', 'no-store');
        if (request.method !== 'GET') {
          response.setHeader('Allow', 'GET');
          response.writeHead(405).end();
          return;
        }
        const query = readOscTrackQuery(request.url);
        if (!query.success) { response.writeHead(400).end(); return; }
        const track = source.trackFor(query.data.player, query.data.trackId);
        try {
          const result = track ? readCover(track) : null;
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        } catch {
          response.writeHead(503).end();
        }
      });
      const libraryPath = resolve(server.config.root, env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite');
      const oscDirectory = resolve(server.config.root, '.local');
      const lyricsSources = {
        cachePath: resolve(server.config.root, '.local/lyrics.sqlite'),
        readDirectory: () => readLocalLrc(env, server.config.root),
      };
      server.middlewares.use('/api/library/lyrics-refresh', libraryLyricsRefresh({
        ...lyricsSources,
        libraryPath,
        userAgent: env.PRODJ_LRCLIB_USER_AGENT,
        log: message => server.config.logger.info(message),
      }));
      server.middlewares.use('/api/library', (request, response) => {
        void handleLibraryCatalog(request, response, libraryPath, lyricsSources, oscDirectory);
      });
      const cachePath = resolve(server.config.root, 'data/lighting.sqlite');
      let cache: LightingDatabase | undefined;
      try {
        if (existsSync(libraryPath)) library = openPlaybackLibrary(libraryPath);
        else if (existsSync(cachePath)) cache = new LightingDatabase(cachePath, true);
      } catch { server.config.logger.warn('[Library] Unavailable; using player data'); }
      const lrclibLifetime = new AbortController();
      const stopLrclibLog = source.subscribe(oscLrclibLog(library?.findLyricsLink,
        message => server.config.logger.info(message, { timestamp: true }),
        resolveOscLrclibId(libraryPath, { userAgent: env.PRODJ_LRCLIB_USER_AGENT, signal: lrclibLifetime.signal })));
      const lookup = (identity: Parameters<LightingDatabase['resolveBank']>[0]) => {
        try {
          // A library miss must never fall through to a less specific cache match.
          return library ? library.resolve(identity) : cache?.resolveBank(identity) ?? null;
        } catch { return null; }
      };
      const lookupSchema = z.object({ title: z.string().min(1), artist: z.string().min(1),
        durationMs: z.number().int().nonnegative(), phrases: z.array(phraseSchema).min(1).max(10000) });
      server.middlewares.use('/api/lighting-cache', (request, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        if (request.method !== 'POST') { response.statusCode = 405; response.end(); return; }
        request.setEncoding('utf8');
        let body = '';
        request.on('data', chunk => {
          body += chunk;
          if (body.length > 1024 * 1024) { response.statusCode = 413; response.end(); request.destroy(); }
        });
        request.on('end', () => {
          if (response.writableEnded) return;
          try {
            const match = lookup(lookupSchema.parse(JSON.parse(body)));
            const includeAssets = request.headers['x-prodj-library'] === '1';
            response.end(JSON.stringify(match && 'library' in match && !includeAssets ? match.cachedBank ?? null : match));
          } catch { response.statusCode = 400; response.end('null'); }
        });
      });
      server.httpServer?.once('close', () => {
        stopLrclibLog();
        lrclibLifetime.abort();
        library?.close();
        cache?.close();
      });
      const rigPatch = new RigPatchStore(resolve(server.config.root, '.local/rig-patch.json'), message => server.config.logger.warn(message));
      const control = new DmxControl(rigPatch.outputPatch());
      const sink = await LightingOutput.open({ ...env, ARTNET_SHOWTEC_ENABLED: undefined }, undefined, authorize ? () => openRbDmx1(authorize) : undefined, () => control.patch);
      server.middlewares.use('/api/rig-patch', (request, response) => {
        void rigPatch.handle(request, response, patch => control.setPatch(patch), () => sink.patchRoutingUnlocked);
      });
      server.middlewares.use('/api/fixture-catalog', (request, response) => {
        void rigPatch.handleCatalog(request, response);
      });
      const lightingStatus = () => {
        const output = sink.status();
        const now = Date.now();
        return {
          ...output, rigRevision: rigPatch.revision,
          frameStale: output.lastSentMs !== null && now - output.lastSentMs >= previewTimeoutMs,
          dmx: { control: control.snapshot(), loopback: sink.monitorStatus() },
          djayInput: source.lightingInput(now)
        };
      };
      server.middlewares.use('/api/lighting-output', (request, response) => {
        const path = request.url?.split('?')[0];
        if (path === '/control') { void handleDmxControl(request, response, control); return; }
        if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
        if (path === '/events') { stream.connect(response, lightingStatus()); return; }
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify(lightingStatus()));
      });
      const oscOnly = env.PUBLIC_PRODJ_OSC_ONLY === 'true';
      const linkSource = new WebSocketEventSource(oscOnly ? null : 'ws://127.0.0.1:8787/events');
      const bridge = new CachedEventSource(linkSource, async identity => lookup(identity));
      const sendOsc = input.source === 'djay-osc';
      const fans = new TwinklyOutput(env.TWINKLY_IP?.trim(), () => control.snapshot(), undefined, server.config.logger);
      const logSession = sessionLogger(line => server.config.logger.info(line, { timestamp: true }));
      const onLink = (snapshot: SessionSnapshot) => {
        if (!sendOsc) fans.update(snapshot);
        logSession(snapshot);
      };
      const monitor = new LightingMonitor(sendOsc ? source : bridge, sink, undefined, control, sendOsc ? undefined : onLink);
      const passive = new ObservedInput(sendOsc ? bridge : source, sendOsc ? onLink : undefined);
      const linkInput = sendOsc ? passive : monitor.input;
      const oscInput = sendOsc ? monitor.input : passive;
      const discovery = new ArtNetDiscovery(env.ARTNET_LOCAL_ADDRESS?.trim() ?? '', message => server.config.logger.warn(message));
      const localAddress = env.ARTNET_LOCAL_ADDRESS?.trim();
      const { device: configuredName, address: configuredAddress, universe: configuredUniverse } = configuredShowtecTarget(env);
      const configuredArtNetTarget = isArtNetUnicastAddress(configuredAddress)
        ? { name: configuredName, address: configuredAddress, universe: configuredUniverse } : null;
      const preferencesPath = resolve(root, '.local/art-net-output.json');
      const warn = (message: string) => server.config.logger.warn(message);
      let preferences = readArtNetPreferences(preferencesPath, {
        enabled: env.ARTNET_SHOWTEC_ENABLED?.trim() !== 'false',
        targets: configuredArtNetTarget ? [configuredArtNetTarget] : []
      }, warn);
      const networkTargets = (targets: typeof preferences.targets): NetworkTarget[] | null => {
        const candidates = localIPv4().filter(({info}) => !localAddress || info.address === localAddress);
        const selected: NetworkTarget[] = [];
        for (const { name, address, universe } of targets) {
          const iface = interfaceForPeer(address, candidates);
          if (!iface) return null;
          selected.push({ device: name, address, universe, localAddress: iface.info.address });
        }
        return selected;
      };
      const savePreferences = (next: typeof preferences) => {
        if (!saveArtNetPreferences(preferencesPath, next, warn)) return 500;
        preferences = next;
        return 204;
      };
      if (preferences.enabled && preferences.targets.length) {
        const selected = networkTargets(preferences.targets);
        if (!selected || !await sink.select(selected)) warn('[Art-Net] DMX-Ausgabe konnte beim Start nicht aktiviert werden.');
      }
      let usbRead: Promise<number | null> | undefined;
      let selectingUsb = false;
      server.middlewares.use('/api/connections/select', (request, response) => {
        void handleJsonCommand(request, response, connectionCommandSchema, async command => {
          if (command.type === 'twinkly') {
            const client = request.socket.remoteAddress?.replace(/^::ffff:/i, '') ?? 'unbekannt';
            if (!command.enabled) { void fans.stop(client); return 204; }
            return !sendOsc && fans.enable(client) ? 204 : 409;
          }
          if (command.type === 'prodj-link') {
            if (oscOnly) return 503;
            try {
              const result = await fetch('http://127.0.0.1:8787/select', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(command), signal: AbortSignal.timeout(2000)
              });
              return result.status;
            } catch { return 503; }
          }
          if (command.type === 'djay-osc-sender') {
            const previous = oscSenders.selected;
            if (!oscSenders.select(command.address, Date.now())) return 404;
            resetOscOnSenderChange(previous);
            return 204;
          }
          if (command.type === 'djay-osc-leader') return source.selectLeader(command.player, Date.now()) ? 204 : 404;
          if (command.type === 'rb-dmx1') {
            if (!authorize || selectingUsb) return 409;
            selectingUsb = true;
            try {
              await usbRead;
              if (!await sink.select('rb-dmx1')) return 409;
              return savePreferences({ ...preferences, enabled: false });
            } finally { selectingUsb = false; }
          }
          if (command.type === 'art-net-off' && sink.status().transport === 'usb') return 409;
          if (command.type === 'art-net-off' || command.type === 'dmx-off') {
            if (!await sink.select(null)) return 409;
            return savePreferences({ ...preferences, enabled: false });
          }
          const scan = discovery?.status(Date.now());
          const nodes = scan?.state === 'complete' ? scan.nodes : [];
          const targets = artNetTargets(nodes, configuredArtNetTarget, preferences.targets);
          const choices = command.type === 'art-net-pair' ? [command, command.secondary] : [command];
          const chosen: typeof preferences.targets = [];
          for (const choice of choices) {
            const node = targets.find(target => target.address === choice.address && target.universe === choice.universe);
            if (!node) return 404;
            const { name, address, universe } = node;
            chosen.push({ name, address, universe });
          }
          const selected = networkTargets(chosen);
          if (!selected || !await sink.select(selected)) return 409;
          for (const node of selected) {
            const discovered = nodes.find(item => item.address === node.address);
            server.config.logger.info(`[Art-Net] Ausgabe · ${deviceLogLabel(discovered ?? { ...node, name: node.device })} · Universum ${node.universe}`);
          }
          return savePreferences({ enabled: true, targets: chosen });
        });
      });
      server.middlewares.use('/api/apelights', (request, response) => apeLights.handle(request, response));
      const bluetooth = new ConnectionsProbe(readApeConnect);
      const usb = new ConnectionsProbe<{ count: number | 'unavailable'; at: number | null }>(async () => {
        const count = await readRbDmx1();
        if (count !== 1 || selectingUsb || sink.status().transport === 'usb') return { count, at: null };
        usbRead = probeRbDmx1().catch(() => null);
        try { return { count, at: await usbRead }; }
        finally { usbRead = undefined; }
      });
      const overview = (now: number): InputOverview => {
        const { state, transport, device, address, universe, lastSentMs, secondaryTarget } = sink.status();
        const { mode, blackout } = control.snapshot();
        return {
          twinkly: fans.status(), sender: input.source, control: { mode, blackout }, output: state, leader: source.leader,
          leaderOverride: source.leaderOverride,
          usbAuthorizationAvailable: !!authorize,
          configuredArtNetTarget, savedArtNetTargets: preferences.targets,
          target: { transport, device, address, universe, secondaryTarget, lastSentMs, recent: lastSentMs !== null && now - lastSentMs <= 5000 },
          linkPackets: linkInput.snapshot.connection.bridge?.lastPackets,
          apeConnect: bluetooth.status, apeLink: apeLights.connectionActivity(),
          rbDmx1: usb.status?.count ?? null, usbPacketAt: usb.status?.at ?? null,
          discovery: discovery?.status(now) ?? null,
          oscSenders: { selected: oscSenders.selected, devices: oscSenders.snapshot(now), endpoints: listening ? oscEndpoints() : [] },
          inputs: {
            'prodj-link': assessInput(linkInput, now),
            'djay-osc': assessInput(oscInput, now, {
              leader: source.leader, listening, hasTransport: player => source.hasTransport(player, now),
              currentSection: player => source.currentSection(player, now)
            })
          }
        };
      };
      const tabletStatus = (now: number) => ipadOverview(linkInput, now, input.source, fans.status(), lightingStatus());
      server.middlewares.use('/api/inputs/events', (request, response) => {
        if (request.method !== 'GET') { response.statusCode = 405; response.end(); return; }
        if (new URL(request.url || '/', 'http://localhost').searchParams.get('view') === 'ipad') {
          tablet.connect(response, tabletStatus(Date.now()));
          return;
        }
        bluetooth.observe(request.url, response);
        usb.observe(request.url, response);
        inputs.connect(response, overview(Date.now()));
      });
      let nextOverview = 0;
      let nextTablet = 0;
      let loggedDevices: string[] = [];
      let reportedFirstScan = false;
      const reported = new Set<string>();
      const timer = setInterval(() => {
        const now = Date.now();
        const previous = oscSenders.selected;
        oscSenders.expireSelection(now);
        resetOscOnSenderChange(previous);
        osc?.expire(now);
        if (tablet.hasClients && now >= nextTablet) {
          tablet.publish(tabletStatus(now));
          nextTablet = now + 100;
        }
        if (now >= nextOverview) {
          apeLights.expireFixtures(now);
          void bluetooth.refresh(now);
          void usb.refresh(now);
          oscInterfaces = localIPv4();
          const status = overview(now);
          inputs.publish(status);
          const devices = [
            ...status.inputs['prodj-link'].devices.map(linkLogLine),
            ...status.inputs['djay-osc'].decks.map(deck => `[djay Pro OSC] Deck ${deck.player} erkannt`),
            ...status.oscSenders.devices.map(device => `[OSC] ${device.djay ? 'djay Pro' : 'OSC'}-Sender ${device.address} erkannt`),
            ...(status.discovery?.state === 'complete' ? status.discovery.nodes.map(device =>
              `[Art-Net] ${deviceLogLabel(device)} · ${device.ports.length} Ports`) : [])
          ];
          for (const device of devices) if (!loggedDevices.includes(device)) server.config.logger.info(device);
          loggedDevices = devices;
          if (status.discovery?.state === 'complete' && !reportedFirstScan) {
            reportedFirstScan = true;
            if (!status.discovery.nodes.length) server.config.logger.info('[Art-Net] Keine Geräte beim Start erkannt.');
          }
          nextOverview = now + 250;
        }
        void monitor.tick().catch(error => {
          const errors = error instanceof AggregateError ? error.errors : [error];
          for (const failure of errors) {
            const message = failure instanceof Error ? failure.message : String(failure);
            if (reported.has(message)) continue;
            reported.add(message);
            server.config.logger.error(message);
          }
        }).finally(() => {
          // Publish the completed send without waiting for the next 30 Hz tick.
          if (stream.hasClients) stream.publish(lightingStatus());
        });
      }, 1000 / 30);
      // Vite configures the next server before closing its predecessor.
      stopByConfig.set(server.config, async () => {
        clearInterval(timer);
        discovery.close();
        for (const close of oscClients) close();
        source.disconnect();
        if (osc === source) osc = undefined;
        passive.close();
        apeLights.close();
        inputs.close();
        tablet.close();
        stream.close();
        await Promise.all([fans.stop(), monitor.close()]);
      });
      server.config.logger.info('[Protokol] Loopback 127.0.0.1:6454 · Universe 0');
      server.config.logger.info(oscOnly
        ? '[Connections] OSC-Modus · Pro DJ Link deaktiviert · Art-Net-Gerätesuche läuft.'
        : '[Connections] Gerätesuche für Pro DJ Link und Art-Net läuft.');
      server.config.logger.info(`[OSC] Empfangsadressen · ${oscEndpoints().join(' · ')} (UDP)`);
      const hardware = sink.status();
      server.config.logger.info(hardware.address
        ? `[Art-Net] ${hardware.state} · ${hardware.address} · Universum ${hardware.universe}${hardware.error ? ` · ${hardware.error}` : ''}`
        : '[Art-Net] Physische Ausgabe deaktiviert.');
    },
    async closeBundle() {
      const config = this.environment.getTopLevelConfig();
      const stop = stopByConfig.get(config);
      stopByConfig.delete(config);
      await stop?.();
    }
  };
  return [monitorPlugin, djayOscRecorder({
    address: '0.0.0.0',
    acceptSender: address => {
      if (address === '127.0.0.1') return true;
      return oscInterfaces.some(({info}) => info.address === address) || !!interfaceForPeer(address, oscInterfaces);
    },
    onDatagram: (address, ms, djay, transport) => {
      const previous = oscSenders.selected;
      const accepted = oscSenders.observe(address, ms, djay, transport);
      resetOscOnSenderChange(previous);
      return accepted;
    },
    onListening: active => { listening = active; if (!active) osc?.disconnect(); },
    onPacket: (messages, ms, restoredTracks) => osc?.accept(messages, ms, restoredTracks),
    mirrorPort: () => env.PRODJ_DJAY_OSC_MIRROR === 'true' ? 10001 : undefined
  }) as Plugin];
}
