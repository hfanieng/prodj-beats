import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { networkInterfaces, type NetworkInterfaceInfoIPv4 } from 'node:os';
import alphatheta, { type Device, type ProlinkNetwork } from 'alphatheta-connect';
import { WebSocket, WebSocketServer } from 'ws';
import type { DiagnosticsEvent, ProDjLinkEvent } from '../src/domain/events';
import { ProdjMixerOnAir } from '../src/infrastructure/prodj-mixer-on-air';
import { decodeProdjBeat, ProdjDeckEvents } from '../src/infrastructure/prodj-deck-events';
import { loadProdjTrackAssets } from '../src/infrastructure/prodj-track-assets';

const ifaceName = process.env.PRODJ_LINK_INTERFACE?.trim() ?? '';
const iface = networkInterfaces()[ifaceName]?.find((entry): entry is NetworkInterfaceInfoIPv4 =>
  entry.family === 'IPv4' && !entry.internal);
const virtualPlayer = 3;
const xdjs = [1, 2, 33];

async function receive() {
  if (ifaceName && !iface) throw new Error('PRODJ_LINK_INTERFACE must name an Ethernet interface with an IPv4 address.');

  const lifetime = new AbortController();
  const { signal } = lifetime;
  const stop = () => lifetime.abort();
  const fail = (error: Error) => lifetime.abort(error);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  // The dev proxy and server-side consumers share this local endpoint.
  const ws = new WebSocketServer({ host: '127.0.0.1', port: 8787, path: '/events', maxPayload: 1024 });
  const udp = createSocket({ type: 'udp4', reuseAddr: true });
  const publish = (event: ProDjLinkEvent) => {
    const message = JSON.stringify(event);
    for (const client of ws.clients) {
      if (client.bufferedAmount > 64 * 1024) client.terminate();
      else if (client.readyState === WebSocket.OPEN) client.send(message);
    }
  };
  let link: ProlinkNetwork | undefined;
  const decks = new ProdjDeckEvents(publish, async status => {
    const network = link;
    if (!network?.isConnected()) return null;
    try {
      await network.startupReady;
      return await loadProdjTrackAssets(network.db, status, network.deviceManager.devices.get(status.trackDeviceId));
    }
    catch {
      console.warn(`[Pro DJ Link] Track assets unavailable for player ${status.deviceId}.`);
      return null;
    }
  });
  const state = new ProdjMixerOnAir(event => {
    publish(event);
    if (event.type === 'device' && !event.payload.active) decks.lost(event.payload.player, event.ms);
  });
  const diagnostics = (now: number): DiagnosticsEvent => ({ type: 'diagnostics', version: 2, ms: now,
    payload: { running: link?.isConnected() ?? false, address: iface?.address ?? null, interfaceName: ifaceName || null,
      interfaceLabel: ifaceName || null, player: link?.virtualDevice?.id ?? null, sendingStatus: iface ? false : null,
      interfaces: iface ? [{ name: ifaceName, label: ifaceName, addresses: [iface.address] }] : [], statuses: decks.statuses() } });
  let timer: ReturnType<typeof setInterval> | undefined;
  let bound = false;
  let nextDiagnostics = 0;

  try {
    ws.on('error', fail);
    await once(ws, 'listening', { signal });
    ws.on('connection', client => {
      client.on('error', () => client.terminate());
      const now = Date.now();
      for (const event of [...state.snapshot(now), ...decks.snapshot(now), diagnostics(now)]) client.send(JSON.stringify(event));
    });

    if (!iface) {
      console.info('[Pro DJ Link] Set PRODJ_LINK_INTERFACE to enable XDJ-XZ reception. OSC and replay are available.');
      if (!signal.aborted) await once(signal, 'abort');
      signal.throwIfAborted();
      return;
    }

    const network = link = await alphatheta.bringOnline({
      iface, vcdjId: virtualPlayer, vcdjName: 'ProDJ Beats', connectMethod: 'active', fullStartup: true
    });
    signal.throwIfAborted();

    // The active library owns a socket on 50001. The XDJ-XZ uses broadcast
    // for mixer On-Air, which also reaches this shared UDP listener.
    udp.on('error', fail);
    udp.once('listening', () => { bound = true; });
    udp.on('message', (packet, remote) => {
      const now = Date.now();
      const beat = decodeProdjBeat(packet);
      const device = beat && network.deviceManager.devices.get(beat.player);
      if (beat && device && beat.player < 33 && /XDJ-XZ/i.test(device.name) && device.ip.address === remote.address) decks.beat(beat, now);
      else if (!beat) state.receive(packet, remote.address, now);
    });
    udp.bind(50001);
    await once(udp, 'listening', { signal });

    const onDevice = (device: Device, active: boolean) => {
      if (xdjs.includes(device.id) && /XDJ-XZ/i.test(device.name)) {
        state.device({ player: device.id, name: device.name, address: device.ip.address, active }, Date.now());
      }
    };
    network.deviceManager.on('connected', device => onDevice(device, true));
    network.deviceManager.on('announced', device => onDevice(device, true));
    network.deviceManager.on('disconnected', device => onDevice(device, false));
    for (const device of network.deviceManager.devices.values()) onDevice(device, true);

    console.info(`[Pro DJ Link] TypeScript receiver ready on ${ifaceName}, waiting for XDJ-XZ.`);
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
      const mixer = devices.get(33);
      if (!mixer || !xdjs.every(id => {
        const device = devices.get(id);
        return device?.ip.address === mixer.ip.address && /XDJ-XZ/i.test(device.name);
      })) return;
      if (devices.has(virtualPlayer)) {
        fail(new Error(`Pro DJ Link player ${virtualPlayer} is already in use.`));
        return;
      }
      try {
        network.connect();
        network.statusEmitter?.on('status', status => {
          const device = devices.get(status.deviceId);
          if (device && status.deviceId < 33 && /XDJ-XZ/i.test(device.name)) decks.status(status, Date.now());
        });
        console.info(`[Pro DJ Link] XDJ-XZ connected as virtual player ${virtualPlayer}.`);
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
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    for (const client of ws.clients) client.terminate();
    if (link?.isConnected()) link.disconnect();
    await Promise.all([
      link?.close(),
      bound ? new Promise<void>(resolve => udp.close(resolve)) : undefined,
      new Promise<void>(resolve => ws.close(() => resolve()))
    ]);
  }
}

try { await receive(); }
catch (error) {
  console.error('[Pro DJ Link]', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
