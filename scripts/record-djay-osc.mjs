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
        args.push(value);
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

const cueWindowMs = 40;
const beatFields = /^\/djay\/turntable([1-4])\/(?:playback\/(bar|beat|time|playing|bpm|segment\/type|segment\/upcomingType)|(song\/(?:loaded|artist|title)))$/;

// Keep control characters escaped without the enclosing JSON quotes.
const terminalLabel = (value) => JSON.stringify(value).slice(1, -1);

export function createBeatLogger(logger) {
  const decks = new Map();

  function flush(deck) {
    const pending = deck.downbeat;
    if (!pending) return;
    clearTimeout(pending.timer);
    deck.downbeat = undefined;
    const cue = pending.cue;
    logger.info(pending.line + formatSections(deck) + (cue ? formatCue(cue, pending.at) : ''));
  }

  function matchCue(deck) {
    const { confirmation, downbeat } = deck;
    if (!confirmation || !downbeat || Math.abs(confirmation.at - downbeat.at) > cueWindowMs) return;
    downbeat.cue ??= confirmation;
    deck.confirmation = undefined;
  }

  function resetCue(deck) {
    deck.confirmation = deck.upcoming = deck.previousUpcoming = undefined;
    if (deck.downbeat) deck.downbeat.cue = undefined;
    flush(deck);
  }

  function observe(messages, at) {
    const updates = new Map();
    for (const { address, args: [value] } of messages) {
      const match = beatFields.exec(address);
      if (!match) continue;
      const [, player, playbackField, songField] = match;
      const update = updates.get(player) ?? {};
      updates.set(player, update);
      update[playbackField ?? songField] = value;
    }

    for (const [player, update] of updates) {
      const deck = decks.get(player) ?? {};
      decks.set(player, deck);
      if (update['song/loaded'] === 0) {
        resetCue(deck);
        decks.delete(player);
        continue;
      }
      if (Object.hasOwn(update, 'playing')) deck.playing = update.playing;
      if (Object.hasOwn(update, 'bpm')) deck.bpm = update.bpm;
      if (Object.hasOwn(update, 'song/artist')) deck.artist = update['song/artist'];
      if (Object.hasOwn(update, 'song/title')) deck.title = update['song/title'];
      const position = update.time;
      const previous = deck.position;
      const jumped = Number.isFinite(position) && previous && (position < previous.value - 0.02 ||
        position - previous.value > Math.max(0.25, 2 * (at - previous.at) / 1000));
      if (Number.isFinite(position)) deck.position = { value: position, at };
      if (deck.playing === 0 || jumped) resetCue(deck);
      if (update.playing === 0 && deck.lastBeat) deck.lastBeat = { location: deck.lastBeat.location };
      if (jumped) {
        deck.lastBeat = undefined;
        deck.current = undefined;
      }

      const upcoming = update['segment/upcomingType'];
      if (deck.playing !== 0 && !jumped && Object.hasOwn(update, 'segment/upcomingType') && deck.upcoming?.type !== upcoming) {
        deck.previousUpcoming = deck.upcoming;
        deck.upcoming = { type: upcoming, at };
      }
      if (Object.hasOwn(update, 'segment/type')) {
        const type = update['segment/type'];
        const from = deck.current;
        deck.current = type;
        if (deck.playing !== 0 && !jumped && from && type && from !== type) {
          // djay can announce the following section just before confirming this one.
          const { upcoming, previousUpcoming } = deck;
          const announcement = upcoming?.type === type ? upcoming :
            (upcoming && at - upcoming.at <= cueWindowMs && previousUpcoming?.type === type ? previousUpcoming : undefined);
          const lead = announcement && announcement.at < at ? at - announcement.at : undefined;
          deck.confirmation = { from, type, at, lead };
          matchCue(deck);
        }
        if (deck.upcoming?.type === type) deck.upcoming = undefined;
        deck.previousUpcoming = undefined;
      }

      // Use both coordinates from one datagram to avoid a second beat at a bar change.
      const { bar, beat } = update;
      if (!Number.isInteger(bar) || bar < 1 || !Number.isInteger(beat) || beat < 1 || beat > 4) continue;
      const previousBeat = deck.lastBeat;
      const location = `${bar}.${beat}`;
      if (deck.playing === 0) {
        deck.lastBeat = { location };
        continue;
      }
      if (previousBeat?.location === location) continue;
      const ordinal = bar * 4 + beat;
      deck.lastBeat = { location, ordinal, at };
      if (!previousBeat && deck.playing !== 1) continue;

      flush(deck);
      const interval = at - previousBeat?.at;
      const measured = previousBeat?.ordinal === ordinal - 1 && interval >= 200 && interval <= 2000;
      const tempo = Number.isFinite(deck.bpm) && deck.bpm > 0 ? ` · ${deck.bpm.toFixed(2)} BPM`
        : measured ? ` · ≈${Math.round(60000 / interval)} BPM` : '';
      const track = [deck.artist, deck.title].filter((value) => typeof value === 'string' && value.trim())
        .map(terminalLabel).join(' · ');
      const time = Number.isFinite(position) ? ` · ${position.toFixed(2)} s` : '';
      const line = `[djay OSC] D${player} · ${track || 'Trackdaten —'} · ${location}${time}${tempo}`;
      if (beat !== 1) {
        logger.info(line + formatSections(deck));
        continue;
      }
      deck.downbeat = { at, line, timer: setTimeout(() => flush(deck), cueWindowMs + 1) };
      matchCue(deck);
    }
  }

  return { observe, close() { for (const deck of decks.values()) flush(deck); } };
}

function formatSections(deck) {
  const next = deck.upcoming?.type;
  const currentLabel = typeof deck.current === 'string' && deck.current ? ` · Abschnitt ${terminalLabel(deck.current)}` : '';
  const nextLabel = typeof next === 'string' && next ? ` · Danach ${terminalLabel(next)}` : '';
  return currentLabel + nextLabel;
}

function formatCue({ from, type, at, lead }, beatAt) {
  const delta = Math.round(at - beatAt);
  const timing = delta > 0 ? `+${delta}` : String(delta);
  const advance = lead === undefined ? '—' : `${(lead / 1000).toFixed(2)} s`;
  return ` · CUE ${terminalLabel(from)} → ${terminalLabel(type)} · Vorlauf ${advance} · Δ ${timing} ms`;
}

export async function startOscRecorder({ root, logger, port = 10000 }) {
  const directory = resolve(root, '.local');
  const output = resolve(directory, 'djay-osc.ndjson');
  const address = '127.0.0.1';
  const socket = createSocket('udp4');
  let file;
  let warned = false;
  let stopping;
  const beats = createBeatLogger(logger);

  function close() {
    stopping ??= new Promise((done) => socket.close(done)).then(() => {
      if (file !== undefined) closeSync(file);
      beats.close();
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
      const recordedMessages = messages.map((message) => message.address.includes('/song/') && message.types.includes('s')
        ? { ...message, args: message.args.map((value) => typeof value === 'string' ? '[redacted]' : value) }
        : message);
      writeSync(file, `${JSON.stringify({ receivedAt, elapsedMs, messages: recordedMessages })}\n`);
      beats.observe(messages, elapsedMs);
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
