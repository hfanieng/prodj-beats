import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';

const bundleHeader = Buffer.from('#bundle\0');

function readString(packet, offset) {
  const end = packet.indexOf(0, offset);
  const next = Math.ceil((end + 1) / 4) * 4;
  if (end === -1 || next > packet.length) throw new Error('Invalid OSC string');
  return [packet.toString('utf8', offset, end), next];
}

export function decodePacket(packet, depth = 0) {
  if (depth > 16) throw new Error('OSC bundle nesting limit exceeded');
  if (packet.subarray(0, bundleHeader.length).equals(bundleHeader)) {
    if (packet.length < 16) throw new Error('Incomplete OSC bundle header');
    const messages = [];
    for (let offset = 16; offset < packet.length;) {
      const length = packet.readUInt32BE(offset);
      offset += 4;
      if (!length || length % 4 !== 0 || offset + length > packet.length) {
        throw new Error('Invalid OSC bundle element size');
      }
      messages.push(...decodePacket(packet.subarray(offset, offset + length), depth + 1));
      offset += length;
    }
    return messages;
  }

  const [address, tagOffset] = readString(packet, 0);
  const [types, argumentOffset] = readString(packet, tagOffset);
  if (!address.startsWith('/') || !types.startsWith(',')) throw new Error('Invalid OSC message');

  let offset = argumentOffset;
  const args = [];
  for (const type of types.slice(1)) {
    switch (type) {
      case 'f': {
        const value = packet.readFloatBE(offset);
        if (!Number.isFinite(value)) throw new Error('Non-finite OSC float');
        args.push(value);
        offset += 4;
        break;
      }
      case 'i':
        args.push(packet.readInt32BE(offset));
        offset += 4;
        break;
      case 's': {
        const [value, next] = readString(packet, offset);
        args.push(address.includes('/song/') ? '[redacted]' : value);
        offset = next;
        break;
      }
      default:
        throw new Error(`Unsupported OSC argument type ${type}`);
    }
  }
  if (offset !== packet.length) throw new Error('Unexpected data after OSC arguments');
  return [{ address, types, args }];
}

function createBeatLogger(logger) {
  const decks = new Map();
  return (messages, receivedAt) => {
    const samples = new Map();
    for (const { address, args: [value] } of messages) {
      const match = /^\/djay\/turntable([1-4])\/(playback\/(?:bar|beat|time|playing|bpm|segment\/(?:type|upcomingType))|song\/loaded)$/.exec(address);
      if (!match) continue;
      const [, player, field] = match;
      if (field === 'song/loaded') {
        if (value === 0) decks.delete(player);
        continue;
      }
      const deck = decks.get(player) ?? {};
      decks.set(player, deck);
      deck[field] = value;

      if (field === 'playback/bar' || field === 'playback/beat') {
        const sample = samples.get(player) ?? {};
        sample[field] = value;
        samples.set(player, sample);
      }
    }

    // Both coordinates come from one datagram, so a bar change yields one beat.
    for (const [player, sample] of samples) {
      const bar = sample['playback/bar'];
      const beat = sample['playback/beat'];
      if (!Number.isInteger(bar) || bar < 1 || !Number.isInteger(beat) || beat < 1 || beat > 4) continue;
      const deck = decks.get(player);
      if (!deck) continue;
      const previous = deck.lastBeat;
      deck.lastBeat = `${bar}:${beat}`;
      const playing = deck['playback/playing'];
      if (previous === deck.lastBeat || playing === 0 || (previous === undefined && playing !== 1)) continue;

      const details = [`Deck ${player}`, `Takt ${bar}`, `Beat ${beat}`];
      const position = deck['playback/time'];
      if (Number.isFinite(position)) details.push(`${position.toFixed(2)} s`);
      const bpm = deck['playback/bpm'];
      if (Number.isFinite(bpm) && bpm > 0) details.push(`${bpm.toFixed(2)} BPM`);
      const current = deck['playback/segment/type'];
      if (typeof current === 'string' && current) details.push(`Abschnitt ${JSON.stringify(current)}`);
      const upcoming = deck['playback/segment/upcomingType'];
      if (typeof upcoming === 'string' && upcoming) details.push(`Nächster Abschnitt ${JSON.stringify(upcoming)}`);
      logger.info(`[djay OSC] ${receivedAt} ${details.join(' · ')}`);
    }
  };
}

export async function startOscRecorder({ root, logger, port = 10000 }) {
  const directory = resolve(root, '.local');
  const output = resolve(directory, 'djay-osc.ndjson');
  const address = '127.0.0.1';
  const socket = createSocket('udp4');
  let file;
  let warned = false;
  let stopping;
  const logBeats = createBeatLogger(logger);

  function close() {
    stopping ??= new Promise((done) => socket.close(done)).then(() => {
      if (file !== undefined) closeSync(file);
    });
    return stopping;
  }

  try {
    const listening = once(socket, 'listening');
    socket.bind(port, address);
    await listening;
    mkdirSync(directory, { recursive: true });
    file = openSync(output, 'a', 0o600);
  } catch (error) {
    await close();
    throw error;
  }
  const startedAt = performance.now();

  function fail(error) {
    logger.error(`[djay OSC] Recording stopped: ${error.message}`);
    void close().catch((closeError) => logger.error(`[djay OSC] ${closeError.message}`));
  }

  socket.on('error', fail);
  socket.on('message', (packet) => {
    const receivedAt = new Date().toISOString();
    const elapsedMs = performance.now() - startedAt;
    let messages;
    try {
      messages = decodePacket(packet).filter(({ address }) => address.startsWith('/djay/'));
    } catch (error) {
      if (!warned) logger.warn(`[djay OSC] Skipping invalid or unsupported datagram: ${error.message}`);
      warned = true;
      return;
    }
    if (messages.length === 0) return;
    try {
      writeSync(file, `${JSON.stringify({ receivedAt, elapsedMs, messages })}\n`);
      logBeats(messages, receivedAt);
    } catch (error) {
      fail(error);
    }
  });

  const boundPort = socket.address().port;
  logger.info(`[djay OSC] Listening on ${address}:${boundPort} → ${output}`);
  return { close, port: boundPort };
}

export function djayOscRecorder() {
  let recorder;
  return {
    name: 'prodj-djay-osc-recorder',
    apply: 'serve',
    async configureServer(server) {
      const { root, logger } = server.config;
      try {
        recorder = await startOscRecorder({ root, logger });
      } catch (error) {
        logger.error(`[djay OSC] Cannot start on 127.0.0.1:10000: ${error.message}`);
      }
    },
    async closeBundle() {
      await recorder?.close();
    }
  };
}
