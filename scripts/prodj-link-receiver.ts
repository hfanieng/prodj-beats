import { ProdjTrackCache } from '../src/infrastructure/prodj-track-cache';
import { mediaSlotLabel } from '../src/domain/media-slot';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createServer } from 'node:http';
import alphatheta, { type Device, type ProlinkNetwork } from 'alphatheta-connect';
import { WebSocket, WebSocketServer } from 'ws';
import type { DiagnosticsEvent, ProDjLinkEvent } from '../src/domain/events';
import { ProdjMixerOnAir } from '../src/infrastructure/prodj-mixer-on-air';
import { decodeProdjBeat, ProdjDeckEvents } from '../src/infrastructure/prodj-deck-events';
import { createTrackLookup, loadProdjTrackAssets } from '../src/infrastructure/prodj-track-assets';
import { playerInterface, targetXdjMac, virtualPlayerId, xdjAddress, xdjIds, xdjMac } from '../src/infrastructure/prodj-interface';
import { interfaceForPeer, localIPv4 } from '../src/infrastructure/local-ipv4';
import { handleJsonCommand } from '../src/infrastructure/dmx-control-api';
import { connectionCommandSchema } from '../src/domain/connection-command';

const interfaceOverride = process.env.PRODJ_LINK_INTERFACE?.trim();
const fullStartup = false;
const virtualPlayer = virtualPlayerId(process.env.PRODJ_LINK_PLAYER);
const localEnv = new URL('../.env.local', import.meta.url);
const targetMac = targetXdjMac(process.env.PRODJ_LINK_XDJ_MAC ??
  (existsSync(localEnv) ? parseEnv(readFileSync(localEnv, 'utf8')).PRODJ_LINK_XDJ_MAC : undefined));

async function receive() {
  const override = localIPv4().find(entry => entry.name === interfaceOverride);
  if (interfaceOverride && !override) throw new Error('PRODJ_LINK_INTERFACE must name an Ethernet interface with an IPv4 address.');
  let selectedInterface = override;
  let selectedAddress: string | undefined;
  let link: ProlinkNetwork | undefined;

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const stop = () => lifetime.abort();
  const fail = (error: Error) => lifetime.abort(error);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  // The dev proxy and server-side consumers share this local endpoint.
  const server = createServer((request, response) => {
    if (request.url !== '/select') { response.writeHead(404).end(); return; }
    void handleJsonCommand(request, response, connectionCommandSchema, command => {
      if (command.type !== 'prodj-link') return 400;
      const peers = link?.deviceManager.devices;
      if (!peers || ![...peers.values()].some(peer => xdjIds.includes(peer.id)
        && peer.ip.address === command.address && /XDJ-XZ/i.test(peer.name))) return 404;
      // A stale browser selection must not override a configured hardware identity.
      if (targetMac) {
        const deck = peers.get(1);
        return deck?.ip.address === command.address && xdjMac(1, deck.macAddr) === targetMac ? 204 : 409;
      }
      if (selectedAddress === command.address) return 204;
      if (link?.isConnected()) return 409;
      const candidate = interfaceForPeer(command.address, override ? [override] : undefined);
      if (!candidate) return 409;
      selectedAddress = command.address;
      selectedInterface = candidate;
      return 204;
    });
  });
  const ws = new WebSocketServer({ server, path: '/events', maxPayload: 1024 });
  const udp = createSocket({ type: 'udp4', reuseAddr: true });
  const publish = (event: ProDjLinkEvent) => {
    const message = JSON.stringify(event);
    for (const client of ws.clients) {
      if (client.bufferedAmount > 64 * 1024) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  };
  const cache = new ProdjTrackCache(new URL('../data/prodj-tracks.sqlite', import.meta.url));
  let lookup: ReturnType<typeof createTrackLookup> | undefined;
  const decks = new ProdjDeckEvents(publish, status => lookup ? lookup(status) : Promise.resolve(null));
  const state = new ProdjMixerOnAir(event => {
    publish(event);
    if (event.type === 'device' && !event.payload.active) decks.lost(event.payload.player, event.ms);
  });
  const diagnostics = (now: number): DiagnosticsEvent => ({ type: 'diagnostics', version: 2, ms: now,
    payload: { running: link?.isConnected() ?? false, address: selectedInterface?.info.address ?? null, interfaceName: selectedInterface?.name ?? null,
      interfaceLabel: selectedInterface?.name ?? null, player: link?.virtualDevice?.id ?? null,
      sendingStatus: selectedInterface ? false : null,
      interfaces: localIPv4().map(({name, info}) => ({ name, label: name, addresses: [info.address] })), lastPackets: state.lastPackets(), statuses: decks.statuses() } });
  let timer: ReturnType<typeof setInterval> | undefined;
  let bound = false;
  let nextDiagnostics = 0;

  try {
    ws.on('error', fail);
    server.on('error', fail);
    server.listen(8787, '127.0.0.1');
    await once(server, 'listening', { signal });
    ws.on('connection', client => {
      client.on('error', () => client.terminate());
      const now = Date.now();
      for (const event of [...state.snapshot(now), ...decks.snapshot(now), diagnostics(now)]) client.send(JSON.stringify(event));
    });

    const network = link = await alphatheta.bringOnline();
    signal.throwIfAborted();

    // The active library owns a socket on 50001. The XDJ-XZ uses broadcast
    // for mixer On-Air, which also reaches this shared UDP listener.
    udp.on('error', fail);
    udp.once('listening', () => { bound = true; });
    udp.on('message', (packet, remote) => {
      const now = Date.now();
      const beat = decodeProdjBeat(packet);
      const device = beat && network.deviceManager.devices.get(beat.player);
      if (remote.address !== selectedAddress) return;
      if (beat && device && beat.player < 33 && /XDJ-XZ/i.test(device.name) && device.ip.address === remote.address) {
        state.received(beat.player, 'Beat', now);
        decks.beat(beat, now);
      }
      else if (!beat) state.receive(packet, remote.address, now);
    });
    udp.bind(50001);
    await once(udp, 'listening', { signal });

    const onDevice = (device: Device, active: boolean) => {
      if (xdjIds.includes(device.id) && /XDJ-XZ/i.test(device.name)) {
        state.device({ player: device.id, name: device.name, address: device.ip.address,
          mac: xdjMac(device.id, device.macAddr), active }, Date.now());
      }
    };
    network.deviceManager.on('connected', device => onDevice(device, true));
    network.deviceManager.on('announced', device => onDevice(device, true));
    network.deviceManager.on('disconnected', device => onDevice(device, false));
    for (const device of network.deviceManager.devices.values()) onDevice(device, true);

    console.info(targetMac ? '[Pro DJ Link] Waiting for the configured XDJ-XZ.'
      : override ? '[Pro DJ Link] Waiting for an XDJ-XZ on the configured interface.'
      : '[Pro DJ Link] Searching for an XDJ-XZ. Select the device in Connections.');
    timer = setInterval(() => {
      const now = Date.now();
      state.expire(now);
      decks.tick(now);
      if (now >= nextDiagnostics) {
        publish(diagnostics(now));
        nextDiagnostics = now + 2000;
      }
      if (network.isConnected()) return;
      const { devices } = network.deviceManager;
      if (!targetMac && !selectedAddress && !override) return;
      const address = xdjAddress(devices, targetMac);
      if (!address || (selectedAddress && selectedAddress !== address)) return;
      const candidate = interfaceForPeer(address, selectedInterface ? [selectedInterface] : undefined);
      if (!candidate) return;
      if (devices.has(virtualPlayer)) {
        fail(new Error(`Pro DJ Link player ${virtualPlayer} is already in use.`));
        return;
      }
      try {
        selectedInterface = candidate;
        selectedAddress = address;
        if (targetMac) console.info(`[Pro DJ Link] XDJ-XZ · MAC ${targetMac} · ${address} · auto`);
        const adapter = playerInterface(selectedInterface.name, selectedInterface.info, process.env.PRODJ_LINK_MAC);
        console.info(`[Pro DJ Link] ${selectedInterface.name} · player MAC: ${adapter.source}`);
        const seen = new Set<number>();
        network.configure({ iface: adapter.info, vcdjId: virtualPlayer, vcdjName: 'ProDJ Beats',
          connectMethod: 'active', fullStartup });
        network.connect();
        lookup = createTrackLookup(network, async status => {
          if (signal.aborted || !network.isConnected()) return null;
          const device = network.deviceManager.devices.get(status.trackDeviceId);
          const { db, statusEmitter, virtualDevice } = network;
          const read = () => loadProdjTrackAssets(db, status, device);
          if (!device || !virtualDevice || !statusEmitter) return read();
          return cache.lookup(status, device, () => statusEmitter.queryMediaSlot({
            device, hostDevice: virtualDevice, slot: status.trackSlot
          }), read);
        });
        const databaseStart = new Map<string, number>();
        network.localdb?.on('fetchProgress', ({ device, slot }) => {
          const key = `Player ${device.id} · ${mediaSlotLabel(device.name, alphatheta.MediaSlot[slot])}`;
          if (databaseStart.has(key)) return;
          databaseStart.set(key, performance.now());
          console.info(`[Pro DJ Link] ${key} · Datenbankübertragung läuft`);
        });
        network.localdb?.on('hydrationDone', ({ device, slot }) => {
          const key = `Player ${device.id} · ${mediaSlotLabel(device.name, alphatheta.MediaSlot[slot])}`;
          const start = databaseStart.get(key);
          databaseStart.delete(key);
          console.info(`[Pro DJ Link] ${key} · Datenbank bereit${start == null ? '' : ' · ab erstem Datenblock ' + Math.round(performance.now() - start) + ' ms'}`);
        });
        network.statusEmitter?.on('status', status => {
          const device = devices.get(status.deviceId);
          if (device && device.ip.address === selectedAddress && status.deviceId < 33 && /XDJ-XZ/i.test(device.name)) {
            const now = Date.now();
            state.received(status.deviceId, 'Status', now);
            decks.status(status, now);
            if (!seen.has(status.deviceId)) {
              seen.add(status.deviceId);
              console.info(`[Pro DJ Link] First deck status · player ${status.deviceId}`);
            }
          }
        });
        setTimeout(() => {
          if (!signal.aborted && !seen.size) console.warn('[Pro DJ Link] No decoded deck status after 15s (UDP 50002).');
        }, 15000).unref();
        console.info(`[Pro DJ Link] XDJ-XZ connected as virtual player ${virtualPlayer} · fullStartup=${fullStartup}.`);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    }, 50);

    if (!signal.aborted) await once(signal, 'abort');
    signal.throwIfAborted();
  } catch (error) {
    if (!signal.aborted || signal.reason?.name !== 'AbortError') throw signal.aborted ? signal.reason : error;
  } finally {
    clearInterval(timer);
    cache.close();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    for (const client of ws.clients) client.terminate();
    if (link?.isConnected()) link.disconnect();
    await Promise.all([
      link?.close(),
      bound ? new Promise<void>(resolve => udp.close(resolve)) : undefined,
      new Promise<void>(resolve => ws.close(() => resolve())),
      new Promise<void>(resolve => server.close(() => resolve()))
    ]);
  }
}

try { await receive(); }
catch (error) {
  console.error('[Pro DJ Link]', error instanceof Error ? error.message : String(error));
  // The library can leave earlier UDP sockets open if a later bind fails.
  process.exit(1);
}
