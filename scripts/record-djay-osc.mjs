import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { handleJsonCommand } from '../src/infrastructure/dmx-control-api.ts';
import { openHistory } from './djay-osc-history.mjs';

const bundleHeader = Buffer.from('#bundle\0');
export const DJAY_OSC_PORT = 10000;
const trackTextAddress = /^\/djay\/turntable[1-4]\/song\/(?:title|artist|album)$/;

function decodeTrackText(value) {
  if (typeof value !== 'string') return value;
  // djay can send Unicode as literal escapes in song metadata.
  return value.replace(/\\\\|\\u[dD][89a-bA-B][0-9a-fA-F]{2}\\u[dD][c-fC-F][0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}/g, escape => {
    if (escape.length === 2) return escape;
    const decoded = JSON.parse(`"${escape}"`);
    return /[\\\p{Cc}\p{Cs}]/u.test(decoded) ? escape : decoded;
  });
}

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
        args.push(trackTextAddress.test(address) ? decodeTrackText(value) : value);
        offset = next;
        break;
      }
      case 'b': {
        const length = packet.readUInt32BE(offset);
        const end = offset + 4 + length;
        const next = Math.ceil(end / 4) * 4;
        if (next > packet.length) throw new Error('Invalid OSC blob');
        args.push(packet.subarray(offset + 4, end));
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
const trackCacheMaxAgeMs = 120_000;
const trackCacheSaveIntervalMs = 5_000;
const beatFields = /^\/djay\/turntable([1-4])\/(?:playback\/(bar|beat|time|phase|playing|bpm|key|segment\/type|segment\/upcomingType)|(song\/(?:loaded|artist|title|album|duration|bpm|key)))$/;
const meterField = /^\/djay\/mixer\/turntable([1-4])\/(meter)$/;

// Keep control characters escaped without the enclosing JSON quotes.
const terminalLabel = (value) => JSON.stringify(value).slice(1, -1);

export function createBeatLogger(logger, initialTracks = []) {
  const decks = new Map();
  const cachedTracks = new Map(initialTracks.map((track) => [track.player, track]));
  let crossfader;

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

  function observe(messages, at, wallTime = Date.now(), onUpdates) {
    const updates = new Map();
    let restoredTracks;
    for (const { address, args: [value] } of messages) {
      if (address === '/djay/mixer/crossfader') {
        if (Number.isFinite(value) && value >= 0 && value <= 1) crossfader = value;
        continue;
      }
      const match = beatFields.exec(address) ?? meterField.exec(address);
      if (!match) continue;
      const [, player, playbackField, songField] = match;
      const update = updates.get(player) ?? {};
      updates.set(player, update);
      update[playbackField ?? songField] = value;
    }

    for (const [player, update] of updates) {
      const deck = decks.get(player) ?? {};
      decks.set(player, deck);
      const stopped = update.playing === 0 && deck.playing !== 0;
      if (Object.hasOwn(update, 'playing')) deck.playing = update.playing;
      if (stopped) {
        resetCue(deck);
        if (deck.lastBeat) deck.lastBeat = { location: deck.lastBeat.location };
        logger.info(`[djay OSC] D${player} STOP`);
      }
      if (update['song/loaded'] === 0) {
        cachedTracks.delete(player);
        resetCue(deck);
        if (deck.playing === 0) decks.set(player, { playing: 0 });
        else decks.delete(player);
        continue;
      }
      const newTrackInfo = Object.hasOwn(update, 'song/artist') || Object.hasOwn(update, 'song/title') || update['song/loaded'] === 1;
      if (newTrackInfo) {
        cachedTracks.delete(player);
        if ((hasTrackLabel(deck.title) && Object.hasOwn(update, 'song/title') && deck.title !== update['song/title']) ||
            (hasTrackLabel(deck.artist) && Object.hasOwn(update, 'song/artist') && deck.artist !== update['song/artist'])) deck.album = undefined;
        if (deck.restored) {
          deck.artist = deck.title = deck.album = undefined;
          deck.duration = deck.baseBpm = deck.bpm = deck.key = undefined;
          deck.restored = deck.trackReported = false;
        }
      }
      if (Object.hasOwn(update, 'song/artist')) deck.artist = update['song/artist'];
      if (Object.hasOwn(update, 'song/title')) deck.title = update['song/title'];
      if (Object.hasOwn(update, 'song/album')) deck.album = hasTrackLabel(update['song/album']) ? update['song/album'] : null;
      if (Object.hasOwn(update, 'song/duration')) deck.duration = positive(update['song/duration']);
      if (Object.hasOwn(update, 'song/bpm')) deck.baseBpm = positive(update['song/bpm']);
      if (Object.hasOwn(update, 'bpm')) deck.bpm = positive(update.bpm);
      if (Object.hasOwn(update, 'key')) deck.key = validKey(update.key);
      if (update['song/loaded'] === 1) deck.loaded = true;
      if (deck.loaded && !deck.trackReported && hasTrackLabel(deck.artist) && hasTrackLabel(deck.title)) {
        deck.trackReported = true;
        deck.reportedAlbum = deck.album;
        const album = deck.album ? ` · ${terminalLabel(deck.album)}` : '';
        logger.info(`[djay OSC] D${player} · ${formatTrack(deck)}${album} · GELADEN`);
      } else if (deck.trackReported && Object.hasOwn(update, 'song/album') && deck.album &&
          deck.album !== deck.reportedAlbum) {
        deck.reportedAlbum = deck.album;
        logger.info(`[djay OSC] D${player} · ${formatTrack(deck)} · Album ${terminalLabel(deck.album)}`);
      }
      const position = update.time;
      const { bar, beat } = update;
      const hasBeat = Number.isInteger(bar) && bar >= 1 && Number.isInteger(beat) && beat >= 1 && beat <= 4;
      if (Number.isFinite(position) && Number.isInteger(bar) && Number.isInteger(beat)) {
        const cached = cachedTracks.get(player);
        if (cached) cachedTracks.delete(player);
        if (cached && hasBeat && matchesTrackCache(cached, position, bar, beat, wallTime)) {
          deck.artist = cached.artist;
          deck.title = cached.title;
          if (deck.album === undefined && hasTrackLabel(cached.album)) deck.album = cached.album;
          deck.duration ??= positive(cached.duration);
          deck.baseBpm ??= positive(cached.baseBpm);
          deck.bpm ??= positive(cached.liveBpm);
          deck.key ??= validKey(cached.key);
          (restoredTracks ??= []).push({ player: Number(player), artist: deck.artist, title: deck.title,
            ...(deck.album !== undefined ? { album: deck.album } : {}),
            duration: deck.duration, baseBpm: deck.baseBpm, liveBpm: deck.bpm, key: deck.key });
          deck.loaded = deck.trackReported = deck.restored = true;
          deck.reportedAlbum = deck.album;
          logger.info(`[djay OSC] D${player} · ${formatTrack(deck)} · CACHE`);
        }
        deck.trackSample = hasBeat ? { position, bar, beat, observedAt: wallTime } : undefined;
      }
      const previous = deck.position;
      const jumped = Number.isFinite(position) && previous && (position < previous.value - 0.02 ||
        position - previous.value > Math.max(0.25, 2 * (at - previous.at) / 1000));
      if (Number.isFinite(position)) deck.position = { value: position, at };
      if (jumped) {
        resetCue(deck);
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
      const previousBeat = deck.lastBeat;
      if (!hasBeat) {
        collectPeak(previousBeat, update.meter);
        continue;
      }
      const location = `${bar}.${beat}`;
      if (deck.playing === 0) {
        deck.lastBeat = { location };
        continue;
      }
      if (previousBeat?.location === location) {
        collectPeak(previousBeat, update.meter);
        continue;
      }
      const ordinal = bar * 4 + beat;
      const consecutive = previousBeat?.ordinal === ordinal - 1;
      // A meter sample in the boundary packet belongs to the new beat.
      deck.lastBeat = { location, ordinal, at, peak: consecutive ? null : undefined };
      collectPeak(deck.lastBeat, update.meter);
      if (!previousBeat && deck.playing !== 1) continue;

      flush(deck);
      const interval = at - previousBeat?.at;
      const measured = consecutive && interval >= 200 && interval <= 2000;
      const tempo = Number.isFinite(deck.bpm) && deck.bpm > 0 ? ` · ${deck.bpm.toFixed(2)} BPM`
        : measured ? ` · ≈${Math.round(60000 / interval)} BPM` : '';
      const track = formatTrack(deck);
      const trackLabel = deck.restored ? `${track} [Cache]` : track;
      const time = Number.isFinite(position) ? ` · ${position.toFixed(2)} s` : '';
      const peak = consecutive && Number.isFinite(previousBeat.peak) ? ` · Peak ${previousBeat.peak.toFixed(1)}` : '';
      const xf = crossfader === undefined ? '' : ` · XF ${Math.round(crossfader * 100)} %`;
      const line = `[djay OSC] D${player} · ${trackLabel || 'Trackdaten —'} · ${location}${time}${tempo}${peak}${xf}`;
      if (beat !== 1) {
        logger.info(line + formatSections(deck));
        continue;
      }
      deck.downbeat = { at, line, timer: setTimeout(() => flush(deck), cueWindowMs + 1) };
      matchCue(deck);
    }
    onUpdates?.(updates, restoredTracks);
    return restoredTracks;
  }

  return {
    observe,
    trackCache(now = Date.now()) {
      // Keep startup candidates until we see their decks or they become too old.
      const tracks = [...cachedTracks.values()].filter(track => now >= track.observedAt && now - track.observedAt <= trackCacheMaxAgeMs);
      for (const [player, { artist, title, album, loaded, playing, trackSample, duration, baseBpm, bpm, key }] of decks) {
        if (loaded && trackSample && hasTrackLabel(artist) && hasTrackLabel(title)) {
          tracks.push({ player, artist, title, album, ...trackSample, duration, baseBpm, liveBpm: bpm, key, stopped: playing === 0 });
        }
      }
      return tracks;
    },
    close() { for (const deck of decks.values()) flush(deck); }
  };
}

function matchesTrackCache(track, position, bar, beat, wallTime) {
  const gap = wallTime - track.observedAt;
  if (gap < 0 || gap > trackCacheMaxAgeMs) return false;
  const advance = position - track.position;
  if (bar === track.bar && beat === track.beat && Math.abs(advance) <= 0.1) return true;
  return !track.stopped && advance > 0 && advance <= 0.1 + 2 * gap / 1000 && bar * 4 + beat >= track.bar * 4 + track.beat;
}

function readTrackCache(path, logger) {
  try {
    const text = readFileSync(path, 'utf8');
    const tracks = JSON.parse(text);
    if (!Array.isArray(tracks)) throw new Error('Invalid track cache');
    return { text, tracks: tracks.filter((track) => track && typeof track.player === 'string' && /^[1-4]$/.test(track.player) &&
      hasTrackLabel(track.artist) && hasTrackLabel(track.title) && Number.isFinite(track.observedAt) &&
      Number.isFinite(track.position) && Number.isInteger(track.bar) && Number.isInteger(track.beat))
      .map(track => ({ ...track, artist: decodeTrackText(track.artist), title: decodeTrackText(track.title),
        album: decodeTrackText(track.album) })) };
  } catch (error) {
    if (error.code !== 'ENOENT') logger.warn('[djay OSC] Track cache could not be read');
    return { text: '[]\n', tracks: [] };
  }
}

function hasTrackLabel(value) {
  return typeof value === 'string' && value.trim() !== '';
}

const positive = (value) => Number.isFinite(value) && value > 0 ? value : undefined;
const validKey = (value) => Number.isInteger(value) && value >= 0 && value <= 23 ? value : undefined;

function formatTrack({ artist, title }) {
  return [artist, title].filter(hasTrackLabel).map(terminalLabel).join(' · ');
}

function collectPeak(beat, meter) {
  if (beat?.peak !== undefined && Number.isFinite(meter)) beat.peak = Math.max(beat.peak ?? -Infinity, meter);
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

/** @typedef {{player: number, artist: string, title: string, album?: string | null, duration?: number, baseBpm?: number, liveBpm?: number, key?: number}} RestoredTrack */
/** @typedef {(messages: readonly {address: string, args: readonly unknown[]}[], ms: number, restoredTracks?: readonly RestoredTrack[]) => void} PacketHandler */
/** @typedef {{ address?: string, acceptSender?: (address: string) => boolean, onDatagram?: (address: string, ms: number, djay: boolean, transport: boolean) => boolean }} OscNetwork */
/** @param {OscNetwork & { root: string, logger: { info: (message: string) => void, warn: (message: string) => void, error: (message: string) => void }, port?: number, onPacket?: PacketHandler, onListening?: (active: boolean) => void, mirrorPort?: number, captureInitially?: boolean }} options */
export async function startOscRecorder({ root, logger, port = DJAY_OSC_PORT, address = '127.0.0.1', acceptSender, onDatagram,
  onPacket, onListening, mirrorPort, captureInitially = false }) {
  const directory = resolve(root, '.local');
  const output = resolve(directory, 'djay-osc.ndjson');
  const cachePath = resolve(directory, 'djay-osc-tracks.json');
  const socket = createSocket('udp4');
  let file;
  let beats;
  let history;
  let offset = 0;

  let savedCacheText;
  let cacheTimer;
  let warned = false;
  let mirrorFailed = false;
  let stopping;
  let recordedSender = '127.0.0.1';

  function saveTrackCache() {
    if (!beats || recordedSender !== '127.0.0.1') return;
    const text = `${JSON.stringify(beats.trackCache())}\n`;
    if (text === savedCacheText) return;
    try {
      writeFileSync(`${cachePath}.tmp`, text, { mode: 0o600 });
      renameSync(`${cachePath}.tmp`, cachePath);
      savedCacheText = text;
    } catch {
      logger.warn('[djay OSC] Track cache could not be saved');
    }
  }

  function close() {
    onListening?.(false);
    clearInterval(cacheTimer);
    stopping ??= new Promise((done) => socket.close(done)).then(async () => {
      await history?.close(Date.now(), offset);
      if (file !== undefined) closeSync(file);
      beats?.close();
      saveTrackCache();
    });
    return stopping;
  }

  try {
    const listening = once(socket, 'listening');
    socket.bind(port, address);
    await listening;
    mkdirSync(directory, { recursive: true });
    const cache = readTrackCache(cachePath, logger);
    savedCacheText = cache.text;
    beats = createBeatLogger(logger, cache.tracks);
    file = openSync(output, 'a', 0o600);
    offset = fstatSync(file).size;
    history = openHistory(directory, resolve(root, process.env.PRODJ_LIBRARY_PATH?.trim() || '.local/library.sqlite'), logger,
      captureInitially);
    cacheTimer = setInterval(saveTrackCache, trackCacheSaveIntervalMs);
    cacheTimer.unref();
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
  socket.on('message', (packet, remote) => {
    if (acceptSender && !acceptSender(remote.address)) return;
    const wallTime = Date.now();
    const receivedAt = new Date(wallTime).toISOString();
    const elapsedMs = performance.now() - startedAt;
    let messages;
    try {
      messages = decodePacket(packet);
    } catch (error) {
      if (!warned) logger.warn(`[djay OSC] Skipping invalid or unsupported datagram: ${error.message}`);
      warned = true;
      return;
    }
    if (!messages.length) return;
    const djay = messages.filter(message => message.address.startsWith('/djay/') && !message.types.includes('b'));
    // Unloaded decks continuously report zero for position, bar and beat.
    const hasTransport = djay.some(({ address, args: [value] }) => {
      const field = /^\/djay\/turntable[1-4]\/playback\/(time|beat|bar)$/.exec(address)?.[1];
      if (!field || !Number.isFinite(value) || value <= 0) return false;
      return field === 'time' || (Number.isInteger(value) && (field !== 'beat' || value <= 4));
    });
    if (onDatagram?.(remote.address, wallTime, djay.length > 0, hasTransport) === false || !djay.length) return;
    if (remote.address !== recordedSender) {
      beats.close();
      saveTrackCache();
      recordedSender = remote.address;
      const tracks = recordedSender === '127.0.0.1' ? readTrackCache(cachePath, logger).tracks : [];
      beats = createBeatLogger(logger, tracks);
    }
    if (mirrorPort !== undefined && !mirrorFailed) {
      socket.send(packet, mirrorPort, '127.0.0.1', (error) => {
        if (error && !mirrorFailed) {
          mirrorFailed = true;
          logger.warn(`[djay OSC] Monitor copy stopped: ${error.message}`);
        }
      });
    }
    try {
      const recordedMessages = djay.map((message) => message.address.includes('/song/') && message.types.includes('s')
        ? { ...message, args: message.args.map((value) => typeof value === 'string' ? '[redacted]' : value) }
        : message);
      const firstByte = offset;
      offset += writeSync(file, `${JSON.stringify({ receivedAt, elapsedMs, sender: remote.address, messages: recordedMessages })}\n`);
      const restoredTracks = beats.observe(djay, elapsedMs, wallTime, (updates, restored) => {
        for (const [deck, update] of updates) {
          const player = Number(deck);
          history.observe(player, update, restored?.find(t => t.player === player),
            remote.address, wallTime, elapsedMs, firstByte);
        }
      });
      onPacket?.(djay, wallTime, restoredTracks);
    } catch (error) {
      fail(error);
    }
  });

  onListening?.(true);
  const boundPort = socket.address().port;
  logger.info(`[djay OSC] Listening on ${address}:${boundPort} → ${output}`);
  return {
    close, port: boundPort,
    captureStatus: () => history.captureStatus(),
    setCapture: enabled => history.setCapture(enabled, Date.now())
  };
}

const captureCommandSchema = z.object({ enabled: z.boolean() }).strict();

/** @param {OscNetwork & { port?: number, onPacket?: PacketHandler, onListening?: (active: boolean) => void, mirrorPort?: () => number | undefined }} options */
export function djayOscRecorder({ port = DJAY_OSC_PORT, address = '127.0.0.1', acceptSender, onDatagram, onPacket, onListening, mirrorPort } = {}) {
  let closeRecorder;
  return {
    name: 'prodj-djay-osc-recorder',
    apply: 'serve',
    configureServer({ httpServer, config: { root, logger }, middlewares }) {
      if (!httpServer) return;
      let recorder;
      const start = () => {
        recorder = startOscRecorder({ root, logger, port, address, acceptSender, onDatagram,
          onPacket, onListening, mirrorPort: mirrorPort?.() }).catch((error) => {
          logger.error(`[djay OSC] Cannot start on ${address}:${port}: ${error.message}`);
        });
      };
      middlewares?.use('/api/djay-osc/capture', async (request, response) => {
        const active = await recorder;
        if (request.method === 'GET') {
          try {
            const status = active?.captureStatus();
            response.writeHead(status ? 200 : 503, {
              'Content-Type': 'application/json', 'Cache-Control': 'no-store'
            });
            response.end(JSON.stringify(status ?? null));
          } catch {
            response.writeHead(503, { 'Cache-Control': 'no-store' }).end();
          }
          return;
        }
        await handleJsonCommand(request, response, captureCommandSchema,
          ({ enabled }) => active?.setCapture(enabled) ? 204 : 409);
      });
      // Vite configures the replacement server before closing its predecessor.
      httpServer.once('listening', start);
      closeRecorder = async () => {
        httpServer.off('listening', start);
        await (await recorder)?.close();
      };
    },
    async closeBundle() {
      await closeRecorder?.();
    }
  };
}
