import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openHistory } from './djay-osc-history.mjs';
import { createSocket } from 'node:dgram';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBeatLogger, decodePacket, djayOscRecorder, startOscRecorder } from './record-djay-osc.mjs';
import { LightingMonitor } from '../src/application/lighting-monitor';
import { ObservedInput } from '../src/application/input-status';
import { OscSenders } from '../src/application/osc-senders';
import { ArtNetAdapter } from '../src/infrastructure/art-net';
import { DjayOscEventSource } from '../src/infrastructure/djay-osc-source';

function oscString(value) {
  const text = Buffer.from(value);
  const padded = Buffer.alloc(Math.ceil((text.length + 1) / 4) * 4);
  text.copy(padded);
  return padded;
}

function message(address, types, args = Buffer.alloc(0)) {
  return Buffer.concat([oscString(address), oscString(types), args]);
}

function floatMessage(address, value) {
  const args = Buffer.alloc(4);
  args.writeFloatBE(value);
  return message(address, ',f', args);
}

function oscBundle(...elements) {
  const header = Buffer.concat([oscString('#bundle'), Buffer.from('0000000000000001', 'hex')]);
  return Buffer.concat([header, ...elements.flatMap((element) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(element.length);
    return [length, element];
  })]);
}

test('the LAN socket switches from an idle remote djay sender to local deck data', { timeout: 2000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-lan-osc-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const seen = [];
  const sender = createSocket('udp4');
  t.after(() => sender.close());
  const packets = Promise.withResolvers();
  const generic = Promise.withResolvers();
  const idle = Promise.withResolvers();
  const senders = new OscSenders();
  const remoteAddress = '192.0.2.10';
  senders.observe(remoteAddress, Date.now(), true);
  const source = new DjayOscEventSource(null);
  const input = new ObservedInput(source);
  t.after(() => input.close());
  const recorder = await startOscRecorder({ root, address: '0.0.0.0', port: 0,
    logger: { info() {}, warn: assert.fail, error: assert.fail },
    onDatagram(address, ms, djay, transport) {
      seen.push([address, djay, transport]);
      if (!djay) generic.resolve();
      if (djay && !transport) idle.resolve();
      return senders.observe(address, ms, djay, transport);
    },
    onPacket(messages, ms) {
      source.accept(messages, ms);
      packets.resolve(messages);
    }
  });
  t.after(() => recorder.close());
  const blob = Buffer.from([0, 0, 0, 1, 0xab, 0, 0, 0]);
  sender.send(message('/external/cue', ',b', blob), recorder.port, '127.0.0.1');
  await generic.promise;
  const deck = '/djay/turntable2/playback';
  sender.send(oscBundle(floatMessage(deck + '/time', 0), floatMessage(deck + '/bar', 0),
    floatMessage(deck + '/beat', 0)), recorder.port, '127.0.0.1');
  await idle.promise;
  assert.equal(senders.selected, remoteAddress);
  sender.send(oscBundle(floatMessage(deck + '/time', 0), floatMessage(deck + '/bar', 1),
    floatMessage(deck + '/beat', 1)), recorder.port, '127.0.0.1');
  const djay = await packets.promise;
  assert.deepEqual(seen, [['127.0.0.1', false, false], ['127.0.0.1', true, false], ['127.0.0.1', true, true]]);
  assert.equal(djay[2].address, deck + '/beat');
  assert.equal(senders.selected, '127.0.0.1');
  assert.deepEqual(input.snapshot.decks.filter(deck => deck.device?.active).map(deck => deck.player), [2]);
  assert.doesNotMatch(readFileSync(join(root, '.local', 'djay-osc.ndjson'), 'utf8'), /external\/cue/);
});

test('one recorder feeds the OSC monitor copy and the Art-Net lighting output', { timeout: 3000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-djay-osc-pilot-'));
  const mirror = createSocket('udp4');
  const artnet = createSocket('udp4');
  const sender = createSocket('udp4');
  t.after(() => { mirror.close(); artnet.close(); sender.close(); });
  await Promise.all([mirror, artnet].map(async (socket) => {
    const listening = once(socket, 'listening');
    socket.bind(0, '127.0.0.1');
    await listening;
  }));
  const source = new DjayOscEventSource(2);
  const sink = await ArtNetAdapter.open({ address: '127.0.0.1', port: artnet.address().port,
    localAddress: '127.0.0.1', localPort: 0 });
  let time = 0;
  const monitor = new LightingMonitor(source, sink, () => time);
  t.after(() => monitor.close());
  let eventTime = 500;
  const recorder = await startOscRecorder({ root, port: 0, mirrorPort: mirror.address().port,
    logger: { info() {}, warn: assert.fail, error: assert.fail }, onPacket: (messages) => source.accept(messages, eventTime += 500) });
  t.after(() => recorder.close());
  t.after(() => rmSync(root, { force: true, recursive: true }));

  const deck = '/djay/turntable2/playback';
  for (const [beat, seconds] of [[1, 0], [2, 0.5]]) {
    const packet = oscBundle(floatMessage(`${deck}/playing`, 1), floatMessage(`${deck}/bpm`, 120),
      floatMessage(`${deck}/bar`, 1), floatMessage(`${deck}/beat`, beat), floatMessage(`${deck}/time`, seconds));
    const copy = once(mirror, 'message');
    sender.send(packet, recorder.port, '127.0.0.1');
    assert.deepEqual((await copy)[0], packet);
  }
  time += 42;
  const frame = once(artnet, 'message');
  await monitor.tick();
  const [buffer] = await frame;
  assert.equal(buffer.subarray(0, 7).toString(), 'Art-Net');
  assert.equal(buffer.readUInt16LE(14), 0);
  assert.ok(buffer.subarray(18).some((value) => value > 0));
});

test('decodes an OSC bundle in message order and keeps the original float value', () => {
  const beat = '/djay/turntable1/playback/beat';
  const segment = '/djay/turntable1/playback/segment/type';
  const bundle = oscBundle(floatMessage(beat, 4), message(segment, ',s', oscString('Chorus')));

  assert.deepEqual(decodePacket(bundle), [
    { address: beat, types: ',f', args: [4] },
    { address: segment, types: ',s', args: ['Chorus'] }
  ]);
  assert.throws(() => decodePacket(bundle.subarray(0, -1)), /bundle element size/);
});

test('preserves empty segment notifications and decodes song text', () => {
  const segment = '/djay/turntable1/playback/segment/type';
  const title = '/djay/turntable1/song/title';
  assert.deepEqual(decodePacket(message(segment, ',')), [{ address: segment, types: ',', args: [] }]);
  assert.deepEqual(decodePacket(message(title, ',s', oscString('Test title'))), [
    { address: title, types: ',s', args: ['Test title'] }
  ]);
});

test('decodes djay Unicode escapes in track metadata while preserving literal and malformed escapes', () => {
  const song = '/djay/turntable1/song/';
  const segment = '/djay/turntable1/playback/segment/type';
  const original = String.raw`It\u2019s a test`;
  const literal = String.raw`\\u2019 \u0000 \ud800 \u20ZZ`;
  const bundle = oscBundle(
    message(song + 'title', ',s', oscString(original)),
    message(song + 'artist', ',s', oscString(String.raw`Ren\u00e9`)),
    message(song + 'album', ',s', oscString(String.raw`Zürich \ud83c\udfb5 ${literal}`)),
    message(segment, ',s', oscString(original))
  );
  assert.deepEqual(decodePacket(bundle).map(({ args: [value] }) => value), [
    'It’s a test', 'René', `Zürich 🎵 ${literal}`, original
  ]);
});

test('logs once per beat change, skips paused decks and records every packet', { timeout: 2000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-djay-osc-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const seen = [];
  let receivedAll;
  const received = new Promise((resolve) => { receivedAll = resolve; });
  const logger = {
    info(line) {
      if (!line.startsWith('[djay OSC] D')) return;
      seen.push(line);
      if (seen.length === 3) receivedAll();
    },
    warn: assert.fail,
    error: assert.fail
  };
  const recorder = await startOscRecorder({ root, logger, port: 0 });
  t.after(() => recorder.close());
  const sender = createSocket('udp4');
  t.after(() => sender.close());
  const playback = '/djay/turntable1/playback';
  const song = '/djay/turntable1/song';
  const sample = (bar, beat) => oscBundle(floatMessage(`${playback}/bar`, bar), floatMessage(`${playback}/beat`, beat));
  const packets = [
    sample(11, 4),
    message(`${song}/title`, ',s', oscString('Test title')),
    message(`${song}/artist`, ',s', oscString('Test artist')),
    message(`${playback}/segment/type`, ',s', oscString('Chorus')),
    sample(12, 1),
    sample(12, 1),
    floatMessage(`${playback}/playing`, 0),
    sample(12, 2),
    floatMessage(`${playback}/playing`, 1),
    sample(12, 3)
  ];
  for (const packet of packets) {
    await new Promise((resolve, reject) => sender.send(packet, recorder.port, '127.0.0.1', (error) => {
      if (error) reject(error);
      else resolve();
    }));
  }
  await received;

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Test artist · Test title · 12.1 · Abschnitt Chorus',
    '[djay OSC] D1 STOP',
    '[djay OSC] D1 · Test artist · Test title · 12.3 · Abschnitt Chorus'
  ]);
  const entries = readFileSync(join(root, '.local/djay-osc.ndjson'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  const expected = packets.map((packet) => decodePacket(packet));
  expected[1][0].args = ['[redacted]'];
  expected[2][0].args = ['[redacted]'];
  assert.deepEqual(entries.map(({ messages }) => messages), expected);
  await recorder.close();
});

function beatLogFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const seen = [];
  const log = createBeatLogger({ info: (line) => seen.push(line) });
  const send = (at, fields, deck = 1) => {
    const mixer = { meter: `mixer/turntable${deck}/meter`, crossfader: 'mixer/crossfader' };
    log.observe(Object.entries(fields).map(([field, value]) => ({
      address: `/djay/${mixer[field] ?? `turntable${deck}/${field.startsWith('song/') ? field : `playback/${field}`}`}`,
      args: [value]
    })), at);
  };
  return { seen, send, tick: (ms) => t.mock.timers.tick(ms) };
}

test('joins confirmations at both edges of the beat-1 window and preserves the previous announcement', (t) => {
  const { seen, send, tick } = beatLogFixture(t);
  send(0, { bar: 8, beat: 4, bpm: 120, 'segment/type': 'Verse', 'segment/upcomingType': 'Chorus' });
  send(1000, { 'segment/upcomingType': 'Chorus' });
  send(3980, { 'segment/upcomingType': 'Break' });
  send(3990, { 'segment/type': 'Chorus' });
  send(4030, { bar: 9, beat: 1 });
  send(4035, { bar: 9, beat: 1 });
  assert.deepEqual(seen, []);
  tick(41);

  send(8000, { bar: 10, beat: 1 });
  tick(40);
  send(8040, { 'segment/upcomingType': 'Outro', 'segment/type': 'Break' });
  tick(1);
  send(9000, { bar: 10, beat: 2 });

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Trackdaten — · 9.1 · 120.00 BPM · Abschnitt Chorus · Danach Break · CUE Verse → Chorus · Vorlauf 3.99 s · Δ -40 ms',
    '[djay OSC] D1 · Trackdaten — · 10.1 · 120.00 BPM · Abschnitt Break · Danach Outro · CUE Chorus → Break · Vorlauf 4.06 s · Δ +40 ms',
    '[djay OSC] D1 · Trackdaten — · 10.2 · 120.00 BPM · Abschnitt Break · Danach Outro'
  ]);
});

test('keeps names per deck and clears the old track on unload', (t) => {
  const { seen, send } = beatLogFixture(t);
  send(0, { 'song/artist': 'Artist 1', 'song/title': 'Old track', bar: 2, beat: 1 });
  send(0, { 'song/artist': 'Artist 2', 'song/title': 'Track 2', bar: 4, beat: 2 }, 2);
  send(500, { bar: 2, beat: 2 });
  send(500, { bar: 4, beat: 3 }, 2);
  send(750, { 'song/loaded': 0 });
  send(1000, { 'song/title': 'New track', bar: 1, beat: 1 });
  send(1500, { bar: 1, beat: 2 });

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Artist 1 · Old track · 2.2 · ≈120 BPM',
    '[djay OSC] D2 · Artist 2 · Track 2 · 4.3 · ≈120 BPM',
    '[djay OSC] D1 · New track · 1.2 · ≈120 BPM'
  ]);
});

test('reports new track metadata once while a deck is stopped', (t) => {
  const { seen, send } = beatLogFixture(t);
  send(0, { playing: 0 }, 2);
  send(20, { 'song/loaded': 0 }, 2);
  send(50, { 'song/artist': 'Artist 2', 'song/title': 'Track 2' }, 2);
  assert.deepEqual(seen, ['[djay OSC] D2 STOP']);
  send(2000, { 'song/loaded': 1 }, 2);
  send(2010, { 'song/loaded': 1, 'song/title': 'Track 2' }, 2);
  send(2500, { bar: 2, beat: 1 }, 2);

  send(3000, { 'song/loaded': 0 }, 2);
  send(4000, { 'song/loaded': 1, 'song/title': 'New track' }, 2);
  assert.equal(seen.length, 2);
  send(4010, { 'song/artist': 'New artist' }, 2);

  assert.deepEqual(seen, [
    '[djay OSC] D2 STOP',
    '[djay OSC] D2 · Artist 2 · Track 2 · GELADEN',
    '[djay OSC] D2 · New artist · New track · GELADEN'
  ]);
});

test('logs the OSC album on load or once when it arrives later', (t) => {
  const { seen, send } = beatLogFixture(t);
  const load = { 'song/loaded': 1, 'song/artist': 'Artist', 'song/title': 'Track' };
  send(0, { ...load, 'song/album': 'First' });
  send(10, { 'song/album': 'First' });
  send(20, { 'song/loaded': 0 });
  send(30, { ...load, 'song/title': 'Another' });
  send(40, { 'song/album': 'Second' });
  send(50, { 'song/album': 'Second' });

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Artist · Track · First · GELADEN',
    '[djay OSC] D1 · Artist · Another · GELADEN',
    '[djay OSC] D1 · Artist · Another · Album Second'
  ]);
});

test('restores a stopped deck after recorder restart without putting track text in NDJSON', { timeout: 2000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const root = mkdtempSync(join(tmpdir(), 'prodj-djay-osc-cache-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const sender = createSocket('udp4');
  t.after(() => sender.close());
  let notify;
  const logger = { info: (line) => notify?.(line), warn: assert.fail, error: assert.fail };
  const first = await startOscRecorder({ root, logger, port: 0 });
  t.after(() => first.close());
  const send = (packet, port, suffix) => new Promise((resolve) => {
    notify = (line) => { if (line.endsWith(suffix)) resolve(line); };
    sender.send(packet, port, '127.0.0.1');
  });
  const sample = [floatMessage('/djay/turntable2/playback/time', 38.5),
    floatMessage('/djay/turntable2/playback/bar', 20), floatMessage('/djay/turntable2/playback/beat', 1)];
  const loaded = oscBundle(...sample, floatMessage('/djay/turntable2/playback/playing', 0),
    floatMessage('/djay/turntable2/song/loaded', 1), message('/djay/turntable2/song/artist', ',s', oscString('Saved artist')),
    message('/djay/turntable2/song/title', ',s', oscString('Saved title')),
    message('/djay/turntable2/song/album', ',s', oscString('Saved album')),
    floatMessage('/djay/turntable2/song/duration', 200), floatMessage('/djay/turntable2/song/bpm', 128),
    floatMessage('/djay/turntable2/playback/bpm', 130), floatMessage('/djay/turntable2/playback/key', 1));
  await send(loaded, first.port, 'GELADEN');
  t.mock.timers.tick(5000);
  assert.equal(statSync(join(root, '.local/djay-osc-tracks.json')).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(join(root, '.local/djay-osc-tracks.json'), 'utf8'))[0]?.title, 'Saved title');
  await first.close();

  const cachePath = join(root, '.local/djay-osc-tracks.json');
  const cached = JSON.parse(readFileSync(cachePath, 'utf8'));
  cached[0].title = String.raw`Saved title\u2019s reprise`;
  writeFileSync(cachePath, JSON.stringify(cached));

  let restored;
  const second = await startOscRecorder({ root, logger, port: 0, onPacket(messages, ms, tracks) { restored = tracks; } });
  t.after(() => second.close());
  assert.equal(await send(oscBundle(...sample), second.port, ' · CACHE'), '[djay OSC] D2 · Saved artist · Saved title’s reprise · CACHE');
  assert.deepEqual(restored, [{ player: 2, artist: 'Saved artist', title: 'Saved title’s reprise', album: 'Saved album',
    duration: 200, baseBpm: 128, liveBpm: 130, key: 1 }]);
  const rawLog = readFileSync(join(root, '.local/djay-osc.ndjson'), 'utf8');
  assert.doesNotMatch(rawLog, /Saved artist|Saved title|Saved album/);
  assert.ok(rawLog.trim().split('\n').flatMap(line => JSON.parse(line).messages)
    .some(message => message.address.endsWith('/song/album') && message.args[0] === '[redacted]'));
  assert.match(rawLog, /\[redacted\]/);
  await second.close();
  const path = join(root, '.local/djay-osc-analysis.sqlite');
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const history = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = history.prepare('SELECT * FROM tracks ORDER BY id').all();
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(t => t.origin), ['osc', 'cache']);
    assert.deepEqual(rows.map(t => t.title), ['Saved title', 'Saved title’s reprise']);
    assert.ok(rows.every(t => t.album === 'Saved album' && t.duration_ms === 200000));
    assert.equal(rows[1].loaded_ms, null);
    assert.equal(rows[0].end_byte, rows[1].first_byte);
    assert.equal(rows[1].end_byte, Buffer.byteLength(rawLog));
    assert.equal(history.prepare('SELECT count(*) n FROM playback').get().n, 0);
  } finally { history.close(); }
});

test('waits for the replacement Vite HTTP listener before rebinding OSC', { timeout: 2000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-djay-osc-vite-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  let listening;
  const started = new Promise((resolve) => { listening = resolve; });
  const logger = { info: listening, warn: assert.fail, error: assert.fail };
  const previous = await startOscRecorder({ root, logger: { ...logger, info() {} }, port: 0 });
  t.after(() => previous.close());
  const plugin = djayOscRecorder({ port: previous.port });
  t.after(() => plugin.closeBundle());
  const httpServer = new EventEmitter();
  plugin.configureServer({ httpServer, config: { root, logger } });
  await previous.close();
  httpServer.emit('listening');
  assert.match(await started, new RegExp(`Listening on 127\\.0\\.0\\.1:${previous.port}`));
});

test('rejects mismatched and expired cached deck positions', () => {
  const seen = [];
  const tracks = ['1', '2'].map((player) => ({ player, artist: 'Old artist', title: 'Old title',
    position: 100, bar: 50, beat: 1, observedAt: player === '1' ? 1000 : 0, stopped: true }));
  const logger = createBeatLogger({ info: (line) => seen.push(line) }, tracks);
  function sample(player, position, bar, beat, at, wallTime) {
    const values = { time: position, bar, beat };
    logger.observe(Object.entries(values).map(([field, value]) => ({
      address: `/djay/turntable${player}/playback/${field}`, args: [value]
    })), at, wallTime);
  }
  sample(1, 25, 10, 1, 0, 2000);
  sample(2, 100, 50, 1, 0, 120001);
  sample(1, 25.5, 10, 2, 500, 2500);
  sample(2, 100.5, 50, 2, 500, 120501);
  assert.equal(seen.length, 2);
  assert.ok(seen.every((line) => line.includes('Trackdaten —')));
});

test('keeps late and other-deck confirmations out of a downbeat cue and clears the lead on pause', (t) => {
  const { seen, send, tick } = beatLogFixture(t);
  send(0, { bar: 1, beat: 4, 'segment/type': 'Intro', 'segment/upcomingType': 'Verse' });
  send(0, { bar: 4, beat: 4, 'segment/type': 'Break', 'segment/upcomingType': 'Chorus' }, 2);
  send(1000, { bar: 2, beat: 1 });
  send(1010, { 'segment/type': 'Chorus' }, 2);
  send(1041, { 'segment/type': 'Verse', 'segment/upcomingType': 'Outro' });
  tick(41);
  send(1200, { playing: 0 });
  send(2000, { playing: 1 });
  send(2400, { bar: 3, beat: 1, 'segment/type': 'Outro' });
  tick(41);

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Trackdaten — · 2.1 · ≈60 BPM · Abschnitt Verse · Danach Outro',
    '[djay OSC] D1 STOP',
    '[djay OSC] D1 · Trackdaten — · 3.1 · Abschnitt Outro · CUE Verse → Outro · Vorlauf — · Δ 0 ms'
  ]);
});

test('logs the preceding beat peak per deck and captures the crossfader at the boundary', (t) => {
  const { seen, send, tick } = beatLogFixture(t);
  send(0, { bar: 4, beat: 3, meter: 4, crossfader: 0.25 });
  send(0, { bar: 9, beat: 2, meter: 2 }, 2);
  send(500, { bar: 4, beat: 4, meter: -12 });
  send(600, { meter: -7.4, crossfader: 0.72 });
  send(650, { bar: 9, beat: 3, meter: -20 }, 2);
  send(900, { meter: -3 }, 2);
  send(1000, { bar: 5, beat: 1, meter: -1 });
  send(1020, { crossfader: 0.30 });
  tick(41);
  send(1300, { bar: 9, beat: 4, meter: -20 }, 2);
  send(1500, { bar: 5, beat: 2, meter: -30 });
  send(2000, { bar: 5, beat: 4, meter: -20 });

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Trackdaten — · 4.4 · ≈120 BPM · XF 25 %',
    '[djay OSC] D2 · Trackdaten — · 9.3 · ≈92 BPM · XF 72 %',
    '[djay OSC] D1 · Trackdaten — · 5.1 · ≈120 BPM · Peak -7.4 · XF 72 %',
    '[djay OSC] D2 · Trackdaten — · 9.4 · ≈92 BPM · Peak -3.0 · XF 30 %',
    '[djay OSC] D1 · Trackdaten — · 5.2 · ≈120 BPM · Peak -1.0 · XF 30 %',
    '[djay OSC] D1 · Trackdaten — · 5.4 · XF 30 %'
  ]);
});

test('logs STOP once per deck until playback resumes, including across unload', (t) => {
  const { seen, send } = beatLogFixture(t);
  send(0, { playing: 1 });
  send(500, { playing: 0 });
  send(501, { playing: 0 });
  send(502, { 'song/loaded': 0 });
  send(503, { playing: 0 });
  send(510, { playing: 0 }, 2);
  send(511, { playing: 0 }, 2);
  send(600, { playing: 1 });
  send(700, { playing: 0 });
  assert.deepEqual(seen, ['[djay OSC] D1 STOP', '[djay OSC] D2 STOP', '[djay OSC] D1 STOP']);
});

test('shows track position and estimated tempo on cold start until djay reports BPM', (t) => {
  const { seen, send } = beatLogFixture(t);
  send(0, { bar: 23, beat: 1, time: 70, 'segment/type': 'Verse', 'segment/upcomingType': 'Chorus' });
  send(600, { bar: 23, beat: 2, time: 70.6 });
  send(900, { bpm: 99.95 });
  send(1200, { bar: 23, beat: 3, time: 71.2 });

  assert.deepEqual(seen, [
    '[djay OSC] D1 · Trackdaten — · 23.2 · 70.60 s · ≈100 BPM · Abschnitt Verse · Danach Chorus',
    '[djay OSC] D1 · Trackdaten — · 23.3 · 71.20 s · 99.95 BPM · Abschnitt Verse · Danach Chorus'
  ]);
});

test('private history separates overlapping decks, pauses, reloads and sender changes', t => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-history-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const db = new DatabaseSync(join(root, 'library.sqlite'));
  db.exec(`CREATE TABLE v_library_tracks(id,title,artist,album,duration_ms,bpm_x100);
    INSERT INTO v_library_tracks VALUES (1,'One','Artist','First',123000,12000),
      (2,'One','Artist','Other',123000,12000),(3,'Two','Artist',NULL,100000,12000)`);
  db.close();
  const history = openHistory(root);
  const check = new DatabaseSync(join(root, 'djay-osc-analysis.sqlite'), { readOnly: true });
  t.after(() => check.close());
  let n = 0;
  function send(player, fields, sender = 'a') {
    n++;
    history.observe(player, fields, undefined, sender, 1000 + n, n, 100 * n);
  }
  const last = () => check.prepare('SELECT * FROM tracks ORDER BY id DESC LIMIT 1').get();
  send(1, { 'song/duration': 123.867 });
  send(1, { 'song/loaded': 1 });
  send(1, { 'song/title': 'One' });
  assert.equal(last().match_status, 'incomplete');
  send(1, { 'song/artist': 'Artist' });
  assert.equal(last().match_status, 'ambiguous');
  send(1, { 'song/album': 'First', 'song/bpm': 120.09, 'song/key': 0, key: 4, bpm: 124, time: 0, playing: 1 });
  assert.equal(last().library_track_id, 1);
  assert.equal(last().song_key, 0);
  assert.equal(last().playback_key, 4);
  send(2, { 'song/title': 'Two', 'song/artist': 'Artist', 'song/duration': 100, 'song/loaded': 1, playing: 1 });
  assert.equal(last().library_track_id, 3);
  send(1, { time: 5, playing: 1 });
  send(1, { playing: 0 });
  send(1, { playing: 1 });
  send(1, { 'song/bpm': 0, 'song/duration': 0 });
  send(1, { 'song/loaded': 0 });
  send(1, { 'song/loaded': 1, 'song/title': 'One', 'song/artist': 'Artist', 'song/duration': 123 });
  assert.equal(last().album, null);
  assert.equal(last().base_bpm, null);
  send(1, { 'song/album': 'Different' });
  assert.equal(last().match_status, 'conflict');
  assert.equal(last().library_track_id, null);
  send(1, { 'song/title': 'New', 'song/loaded': 1 }, 'b');
  assert.equal(last().artist, null);
  history.close(1020, 2000);
  assert.deepEqual(check.prepare('SELECT end_reason FROM tracks ORDER BY id').all().map(t => t.end_reason),
    ['unload', 'sender-change', 'sender-change', 'recorder-close']);
  assert.deepEqual(check.prepare('SELECT track_id,start_byte,end_byte,end_reason FROM playback ORDER BY id')
    .all().map(row => Object.values(row)), [[1,500,800,'stop'], [2,600,1400,'sender-change'], [1,900,1100,'unload']]);
  assert.equal(check.prepare('SELECT duration_ms FROM tracks WHERE id=1').get().duration_ms, 123867);
  assert.equal(check.prepare('PRAGMA foreign_key_check').get(), undefined);
});

function lockedHistory(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = mkdtempSync(join(tmpdir(), 'prodj-private-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const logs = [];
  const logger = { warn: line => logs.push(line), info: line => logs.push(line) };
  const history = openHistory(root, undefined, logger);
  const db = new DatabaseSync(join(root, 'djay-osc-analysis.sqlite'));
  t.after(() => db.close());
  return { root, db, history, logs, logger };
}

test('reader blocking commit rolls back deck IDs and replays overlapping decks once in byte order', async t => {
  const { db, history, logs, root } = lockedHistory(t);
  db.exec('BEGIN; SELECT * FROM tracks');
  const send = (player, n, update) => history.observe(player, update, undefined, 'private-sender', n, n, n * 100);
  send(1, 1, { 'song/title': 'private-title', playing: 1, time: 0 });
  send(2, 2, { 'song/title': 'second', playing: 1 });
  send(1, 3, { bpm: 128, time: 2 });
  send(1, 4, { playing: 0 });
  t.mock.timers.tick(50);
  assert.equal(db.prepare('SELECT count(*) n FROM tracks').get().n, 0);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /write failed: SQLITE_BUSY/);
  db.exec('COMMIT');
  t.mock.timers.tick(100);
  assert.match(logs[1], /resumed/);
  assert.ok(logs.every(line => !line.includes(root) && !line.includes('private-')));
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 1);
  assert.deepEqual(db.prepare('SELECT player,first_byte,live_bpm FROM tracks ORDER BY id').all().map(Object.values),
    [[1, 100, 128], [2, 200, null]]);
  assert.deepEqual(db.prepare('SELECT start_byte,end_byte,end_position_ms FROM playback ORDER BY id').all().map(Object.values),
    [[100, 400, 2000], [200, null, null]]);
  db.exec('BEGIN IMMEDIATE');
  send(2, 5, { bpm: 125 });
  db.exec('ROLLBACK');
  t.mock.timers.tick(50);
  assert.equal(db.prepare('SELECT live_bpm FROM tracks WHERE player=2').get().live_bpm, 125);
  await history.close(6, 600);
  assert.equal(db.prepare('SELECT count(*) n FROM playback').get().n, 2);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('exclusive lock at startup recovers without new OSC packets and close cancels delayed retries', async t => {
  const { db, history, logs, logger, root } = lockedHistory(t);
  await history.close(0, 0);
  db.exec('BEGIN EXCLUSIVE');
  const next = openHistory(root, undefined, logger);
  next.observe(1, { 'song/loaded': 1, playing: 1 }, undefined, 'a', 100, 1, 10);
  assert.match(logs[0], /open failed: SQLITE_BUSY/);
  db.exec('ROLLBACK');
  t.mock.timers.tick(50);
  assert.equal(db.prepare('SELECT count(*) n FROM playback').get().n, 1);
  db.exec('BEGIN IMMEDIATE');
  next.observe(1, { playing: 0 }, undefined, 'a', 200, 2, 20);
  db.exec('ROLLBACK');
  await next.close(300, 30);
  const count = logs.length;
  t.mock.timers.tick(10000);
  assert.equal(logs.length, count);
  assert.equal(db.prepare('SELECT end_byte FROM playback').get().end_byte, 20);
  assert.equal(db.prepare('SELECT close_reason FROM sessions').get().close_reason, 'recorder-close');
});

test('SQLite diagnostics omit trigger text and retry a failed metadata update atomically', async t => {
  const { db, history, logs } = lockedHistory(t);
  db.exec("CREATE TRIGGER reject_update BEFORE UPDATE ON tracks BEGIN SELECT RAISE(ABORT, 'sensitive detail'); END");
  history.observe(1, { 'song/title': 'sensitive title' }, undefined, 'a', 100, 1, 10);
  assert.match(logs[0], /SQLITE_CONSTRAINT/);
  assert.doesNotMatch(logs[0], /sensitive/);
  assert.equal(db.prepare('SELECT count(*) n FROM sessions').get().n, 0);
  db.exec('DROP TRIGGER reject_update');
  t.mock.timers.tick(50);
  assert.equal(db.prepare('SELECT count(*) n FROM tracks').get().n, 1);
  await history.close(200, 20);
});

test('buffer overflow marks the gap and never extends a previous playback across lost events', async t => {
  const { db, history, logs } = lockedHistory(t);
  const event = (ms, update) => history.observe(1, update, undefined, 'a', ms, ms, ms * 10);
  event(1, { 'song/title': 'Before', playing: 1 });
  db.exec('BEGIN IMMEDIATE');
  event(2, { playing: 0 });
  for (let i = 3; i <= 8200; i++) event(i, { time: i });
  event(8201, { 'song/title': 'After', playing: 1 });
  db.exec('ROLLBACK');
  t.mock.timers.tick(50);
  await history.close(8202, 82020);
  assert.equal(logs.filter(line => line.includes('buffer full')).length, 1);
  assert.deepEqual(db.prepare('SELECT start_byte,end_byte,end_reason FROM playback ORDER BY id').all().map(Object.values),
    [[10, 20, 'history-gap'], [82010, 82020, 'recorder-close']]);
});

test('OSC forwarding and redacted recording continue during a private history lock', { timeout: 5000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-osc-lock-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const mirror = createSocket('udp4'), sender = createSocket('udp4');
  t.after(() => { mirror.close(); sender.close(); });
  const bound = once(mirror, 'listening');
  mirror.bind(0, '127.0.0.1');
  await bound;
  const logs = [], events = new EventEmitter();
  let packets = 0;
  const recorder = await startOscRecorder({ root, port: 0, mirrorPort: mirror.address().port,
    onPacket: () => { packets++; },
    logger: { warn: line => logs.push(line), error: assert.fail,
      info: line => { if (line.includes('History resumed')) events.emit('resumed'); } } });
  t.after(() => recorder.close());
  const db = new DatabaseSync(join(root, '.local', 'djay-osc-analysis.sqlite'));
  t.after(() => db.close());
  db.exec('BEGIN EXCLUSIVE');
  const deck = '/djay/turntable1';
  for (const packet of [message(deck + '/song/title', ',s', oscString('Synthetic private title')),
    floatMessage(deck + '/playback/playing', 1), floatMessage(deck + '/playback/playing', 0)]) {
    const copy = once(mirror, 'message');
    sender.send(packet, recorder.port, '127.0.0.1');
    assert.deepEqual((await copy)[0], packet);
  }
  assert.equal(packets, 3);
  assert.match(logs[0], /SQLITE_BUSY/);
  const data = readFileSync(join(root, '.local', 'djay-osc.ndjson'), 'utf8');
  assert.doesNotMatch(data, /Synthetic private title/);
  assert.match(data, /\[redacted\]/);
  const resumed = once(events, 'resumed');
  db.exec('ROLLBACK');
  await resumed;
  await recorder.close();
  assert.equal(db.prepare('SELECT title FROM tracks').get().title, 'Synthetic private title');
  const playback = db.prepare('SELECT start_byte,end_byte,end_reason FROM playback').get();
  const lines = data.split('\n');
  assert.deepEqual(Object.values(playback), [Buffer.byteLength(lines[0]) + 1,
    Buffer.byteLength(lines[0] + lines[1]) + 2, 'stop']);
});

test('capture controls keep the OSC receiver and existing playback history independent', { timeout: 5000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-osc-capture-'));
  const sender = createSocket('udp4');
  const received = new EventEmitter();
  const recorder = await startOscRecorder({ root, port: 0, onPacket: () => received.emit('packet'),
    logger: { info() {}, warn: assert.fail, error: assert.fail } });
  t.after(async () => {
    sender.close();
    await recorder.close();
    rmSync(root, { force: true, recursive: true });
  });
  const prefix = '/djay/turntable1/';
  async function send(...messages) {
    const forwarded = once(received, 'packet');
    sender.send(oscBundle(...messages), recorder.port, '127.0.0.1');
    await forwarded;
  }
  const field = (path, value) => floatMessage(prefix + path, value);
  const beat = (n, time) => [field('playback/bar', 1), field('playback/beat', n), field('playback/time', time)];
  assert.equal(recorder.captureStatus().enabled, false);
  await send(field('song/loaded', 1), field('song/duration', 2), field('playback/playing', 1), ...beat(1, 0));
  assert.deepEqual(recorder.captureStatus().playbacks, []);
  const previewBeat = recorder.captureStatus().preview.find(row => row.kind === 'beat');
  assert.equal(previewBeat.deck, 1);
  assert.equal(previewBeat.beatInBar, 1);
  assert.equal(previewBeat.positionMs, 0);
  const db = new DatabaseSync(join(root, '.local', 'djay-osc-analysis.sqlite'), { readOnly: true });
  t.after(() => db.close());
  assert.equal(db.prepare('SELECT count(*) n FROM track_events').get().n, 0);
  assert.equal(recorder.setCapture(true), true);
  assert.deepEqual(recorder.captureStatus().preview, []);
  await send(...beat(2, 0.5));
  await send(...beat(2, 0.51));
  assert.equal(recorder.captureStatus().playbacks[0].beats, 1);
  assert.equal(recorder.captureStatus().playbacks[0].coverage, 'recording');
  assert.equal(recorder.setCapture(false), true);
  await send(...beat(3, 1));
  await send(field('playback/playing', 0));
  const stopped = recorder.captureStatus();
  assert.equal(stopped.enabled, false);
  assert.equal(stopped.playbacks[0].beats, 1);
  assert.equal(stopped.playbacks[0].coverage, 'partial');
  assert.equal(recorder.setCapture(true), true);
  assert.deepEqual(recorder.captureStatus().playbacks, []);
  assert.equal(db.prepare('SELECT end_reason FROM playback').get().end_reason, 'stop');
  assert.equal(db.prepare("SELECT count(*) n FROM track_events WHERE kind='beat'").get().n, 1);
  const positionStarts = db.prepare("SELECT count(*) n FROM track_events WHERE kind='position-start'").get().n;
  assert.equal(positionStarts, 1);
});

test('capture preview retains only the last twenty events without saving them', async t => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-osc-preview-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const history = openHistory(root, undefined, { info() {}, warn: assert.fail }, false);
  for (let i = 0; i < 24; i++) {
    const ms = i * 100;
    history.observe(1, { playing: 1, time: i / 10, bar: Math.floor(i / 4) + 1, beat: i % 4 + 1 },
      undefined, 'private', ms, ms, i);
  }
  const preview = history.captureStatus().preview;
  assert.equal(preview.length, 20);
  assert.deepEqual(preview.map(row => row.receivedMs), Array.from({ length: 20 }, (_, i) => (23 - i) * 100));
  await history.close(2400, 24);
  const db = new DatabaseSync(join(root, 'djay-osc-analysis.sqlite'), { readOnly: true });
  try { assert.equal(db.prepare('SELECT count(*) n FROM track_events').get().n, 0); }
  finally { db.close(); }
});

function movingSample(i) {
  const ordinal = 3 + Math.floor(i / 5);
  return { time: 31 + i / 10, bar: Math.floor(ordinal / 4) + 1, beat: ordinal % 4 + 1 };
}

test('restart during overlap restores both decks from observed motion with and without a cache', async t => {
  const { db, history } = lockedHistory(t);
  const cached = { title: 'Cached', artist: 'Example', duration: 200 };
  for (let i = 0; i <= 10; i++) {
    history.observe(1, movingSample(i), undefined, 'a', 1000 + i * 100, i * 100, 100 + i * 10);
    history.observe(2, movingSample(i), i === 0 ? cached : undefined, 'a',
      1001 + i * 100, 1 + i * 100, 101 + i * 10);
    if (i === 9) assert.equal(db.prepare('SELECT count(*) n FROM playback').get().n, 0);
  }
  assert.deepEqual(Object.values(db.prepare('SELECT started_ms,first_byte FROM sessions').get()), [1000, 100]);
  const tracks = () => db.prepare('SELECT player,origin,title,loaded_ms,first_byte FROM tracks ORDER BY player').all().map(Object.values);
  assert.deepEqual(tracks(), [[1,'osc',null,null,100],[2,'cache','Cached',null,101]]);
  history.observe(1, { 'song/title': 'Late', playing: 1 }, undefined, 'a', 2100, 1100, 210);
  history.observe(2, { playing: 0 }, undefined, 'a', 2200, 1200, 220);
  history.observe(2, { playing: 1 }, undefined, 'a', 2300, 1300, 230);
  history.observe(1, { 'song/loaded': 0 }, undefined, 'a', 2400, 1400, 240);
  await history.close(2500, 250);
  assert.deepEqual(tracks()[0], [1,'osc','Late',null,100]);
  assert.deepEqual(db.prepare(`SELECT t.player,p.start_origin,p.started_ms,p.start_byte,p.start_position_ms,p.end_reason
    FROM playback p JOIN tracks t ON p.track_id=t.id ORDER BY p.start_byte`).all().map(Object.values),
    [[1,'motion',1000,100,31000,'unload'],[2,'motion',1001,101,31000,'stop'],[2,'osc',2300,230,32000,'recorder-close']]);
});

test('restart ignores stationary cues, seeks, broken beats, stops, gaps and motion outside startup', async t => {
  const { db, history } = lockedHistory(t);
  for (const kind of ['cue','seek','reverse','beat','paused','gap','late','static beat','unload']) {
    for (let i = 0; i <= 12; i++) {
      const sample = movingSample(i);
      if (kind === 'cue') sample.time = 31;
      if (kind === 'seek' && i >= 4) sample.time += 20;
      if (kind === 'reverse' && i === 4) sample.time -= 1;
      if (kind === 'beat' && i === 5) sample.bar += 2;
      if (kind === 'paused' && !i) sample.playing = 0;
      if (kind === 'static beat') Object.assign(sample, { bar: 2, beat: 1 });
      if (kind === 'unload' && i === 6) sample['song/loaded'] = 0;
      const elapsed = i * 100 + (kind === 'late' ? 5100 : kind === 'gap' && i >= 5 ? 500 : 0);
      history.observe(1, sample, undefined, kind, elapsed, elapsed, i);
    }
    assert.equal(db.prepare('SELECT count(*) n FROM playback').get().n, 0, kind);
  }
  await history.close(8000, 100);
});

test('explicit start without metadata survives a locked commit and late title without duplication', async t => {
  const { db, history } = lockedHistory(t);
  db.exec('BEGIN; SELECT * FROM playback');
  history.observe(1, { playing: 1, time: 4 }, undefined, 'a', 1000, 100, 10);
  history.observe(1, { 'song/title': 'Late' }, undefined, 'a', 1050, 150, 20);
  db.exec('COMMIT');
  t.mock.timers.tick(50);
  await history.close(1200, 30);
  assert.deepEqual(db.prepare(`SELECT t.title,p.start_origin,p.start_byte,p.start_position_ms,t.loaded_ms
    FROM tracks t JOIN playback p ON p.track_id=t.id`).all().map(Object.values), [['Late','osc',10,4000,null]]);
});

test('compact history stores each deck’s beat changes, sections and transport boundaries', async t => {
  const { db, history } = lockedHistory(t);
  const send = (deck, ms, update) => history.observe(deck, update, undefined, 'private', ms, ms, ms);
  send(1, 0, { 'song/loaded': 1, 'song/title': 'First', 'segment/type': 'Intro' });
  send(1, 10, { playing: 1, time: 0, bar: 1, beat: 1, phase: 0 });
  send(2, 20, { 'song/loaded': 1, playing: 1, bar: 8, beat: 3 });
  send(1, 200, { time: 0.19, bar: 1, beat: 1, phase: 0.4 });
  send(1, 490, { time: 0.48, bar: 1, beat: 1, phase: 0.96 }); // Gap in transport samples.
  send(1, 530, { time: 0.52, bar: 1, beat: 2, phase: 0.04 });
  send(1, 540, { 'segment/type': 'Verse' });
  send(1, 550, { time: 0.54, bar: 1, beat: 2, 'segment/type': 'Verse' });
  send(1, 560, { time: 0.1, bar: 1, beat: 1 });
  send(1, 570, { playing: 0 });
  send(1, 580, { time: 0.15, bar: 1, beat: 1 });
  send(1, 590, { playing: 1, time: 0.16, bar: 1, beat: 1 });
  send(1, 600, { 'song/loaded': 0 });
  await history.close(610, 610);
  const rows = db.prepare(`SELECT track_id,playback_id,position_ms,bar,beat_in_bar,value
    FROM track_events WHERE kind='beat' ORDER BY id`).all().map(row => Object.values(row));
  assert.deepEqual(rows, [
    [1, 1, 0, 1, 1, 'sample'], [2, 2, null, 8, 3, 'sample'],
    [1, 1, 480, 1, 1, 'sample'], [1, 1, 500, 1, 2, 'phase'],
    [1, 1, 100, 1, 1, 'sample'], [1, 3, 160, 1, 1, 'sample']
  ]);
  assert.deepEqual(db.prepare(`SELECT kind,value FROM track_events WHERE track_id=1
    AND kind NOT IN ('beat','position-start','position-end') ORDER BY id`).all().map(row => Object.values(row)),
  [['load', null], ['start', 'osc'], ['section', 'Intro'], ['gap', null], ['section', 'Verse'],
    ['seek', null], ['stop', 'stop'], ['start', 'osc'], ['section', 'Verse'], ['stop', 'unload'], ['unload', null]]);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

test('upgrading a v1 history preserves old rows and never assigns a retrospectively inferred start', async t => {
  const { root, db, history } = lockedHistory(t);
  await history.close(0, 0);
  db.exec(`DROP VIEW v_track_metadata; DROP TABLE track_supplements; DROP TABLE track_events;
    ALTER TABLE tracks DROP COLUMN artist_origin; ALTER TABLE tracks DROP COLUMN album_origin;
    ALTER TABLE playback DROP COLUMN start_origin;
    PRAGMA user_version=1;
    INSERT INTO sessions(id,sender,started_ms,first_byte) VALUES(1,'a',100,1);
    INSERT INTO tracks(id,session_id,player,origin,observed_ms,first_byte,first_elapsed_ms,match_status)
    VALUES(1,1,1,'osc',100,1,0,'incomplete');
    INSERT INTO playback(track_id,started_ms,start_byte) VALUES(1,200,2)`);
  const next = openHistory(root);
  await next.close(300, 3);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.equal(db.prepare('SELECT count(*) n FROM track_events').get().n, 0);
  assert.deepEqual(Object.values(db.prepare('SELECT started_ms,start_byte,start_origin,ended_ms FROM playback').get()),
    [200,2,'legacy',null]);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});

function supplementHistory(t) {
  const root = mkdtempSync(join(tmpdir(), 'prodj-supplements-'));
  const library = new DatabaseSync(join(root, 'library.sqlite'));
  library.exec(`CREATE TABLE v_library_tracks(id,title,artist,album,duration_ms,bpm_x100,musical_key);
    INSERT INTO v_library_tracks VALUES (1,'One','Artist','First',123000,12000,'C'),
      (2,'Two','Artist','Other',123000,12000,'C'),(3,'Two','Artist','Third',123000,12000,'C')`);
  library.close();
  const seen = [];
  const history = openHistory(root, undefined, { info: line => seen.push(line), warn: assert.fail });
  const db = new DatabaseSync(join(root, 'djay-osc-analysis.sqlite'), { readOnly: true });
  t.after(async () => { await history.close(999, 999); db.close(); rmSync(root, { force: true, recursive: true }); });
  const send = (player, ms, update, cache) => history.observe(player, update, cache, 'a', ms, ms, ms);
  const last = player => db.prepare('SELECT * FROM v_track_metadata WHERE player=? ORDER BY id DESC LIMIT 1').get(player);
  return { send, last, db, history, seen };
}

test('library fields stay separate, yield to late OSC data and cannot change playback or leak to another load', t => {
  const { send, last, db, history, seen } = supplementHistory(t);
  const song = { 'song/title': 'One', 'song/duration': 123, 'song/key': 0, 'song/bpm': 120, playing: 1 };
  send(1, 1, song);
  const row = last(1);
  assert.deepEqual([row.artist, row.album, row.match_status, row.library_track_id], [null, null, 'incomplete', null]);
  assert.deepEqual([row.effective_artist, row.effective_album, row.artist_source, row.album_source,
    row.supplement_candidates, row.supplement_library_id], ['Artist', 'First', 'library', 'library', 1, 1]);
  assert.deepEqual(history.captureStatus().supplements.map(s => ({ ...s })),
    [{ deck: 1, title: 'One', artist: 'Artist', album: 'First' }]);
  send(2, 2, { ...song, 'song/title': 'Two' });
  assert.equal(last(2).effective_artist, 'Artist');
  assert.equal(last(2).effective_album, null);
  assert.equal(last(2).supplement_library_id, null);
  assert.equal(history.captureStatus().supplements.length, 1);
  send(1, 3, { bpm: 132, key: 1 });
  assert.equal(last(1).effective_artist, 'Artist');
  send(1, 4, { 'song/artist': 'Original' });
  assert.equal(last(1).id, row.id);
  assert.equal(last(1).artist_source, 'osc');
  assert.equal(last(1).effective_album, null);
  assert.deepEqual(history.captureStatus().supplements, []);
  assert.equal(db.prepare('SELECT count(*) n FROM playback').get().n, 2);
  send(1, 5, { 'song/loaded': 0 });
  send(1, 6, { ...song, 'song/title': 'One (Edit)' });
  assert.equal(last(1).effective_artist, null);
  assert.equal(last(2).supplement_candidates, 2);
  assert.deepEqual(seen, ['[djay OSC] D1 · One · Album First (Library)']);
});

test('the validated cache wins and a conflicting original key removes the suggestion', t => {
  const { send, last } = supplementHistory(t);
  send(1, 1, {}, { artist: 'Artist', title: 'One', duration: 123, baseBpm: 120 });
  assert.equal(last(1).artist_source, 'cache');
  assert.equal(last(1).effective_album, 'First');
  send(1, 2, { 'song/key': 1 });
  assert.equal(last(1).effective_album, null);
  send(1, 3, { 'song/key': 0 });
  assert.equal(last(1).effective_album, 'First');
  send(1, 4, { 'song/album': 'Actual' });
  assert.equal(last(1).effective_album, 'Actual');
  assert.equal(last(1).album_source, 'osc');
  assert.equal(last(1).supplement_candidates, null);
});

test('only the rapid zero BPM and duration unload sequence preserves a previous key match', t => {
  const { send, last } = supplementHistory(t);
  for (const player of [1, 2, 3]) {
    send(player, 1, { 'song/title': 'One', 'song/duration': 123, 'song/bpm': 120, 'song/key': 0 });
    send(player, 10, { 'song/key': 1 });
    assert.equal(last(player).effective_artist, null);
    if (player !== 2) send(player, 11, { 'song/bpm': 0, 'song/duration': 0 });
    send(player, player === 3 ? 100 : 12, { 'song/loaded': 0 });
    assert.equal(last(player).song_key, 1);
    assert.equal(last(player).supplement_song_key, player === 1 ? 0 : null);
    assert.equal(last(player).effective_artist, player === 1 ? 'Artist' : null);
  }
});

test('v2 upgrade keeps previous incomplete tracks untouched and supplements only new observations', async t => {
  const { root, db, history } = lockedHistory(t);
  await history.close(0, 0);
  db.exec(`DROP VIEW v_track_metadata; DROP TABLE track_supplements; DROP TABLE track_events;
    ALTER TABLE tracks DROP COLUMN artist_origin; ALTER TABLE tracks DROP COLUMN album_origin;
    PRAGMA user_version=2;
    INSERT INTO sessions(id,sender,started_ms,first_byte) VALUES(1,'a',1,1);
    INSERT INTO tracks(id,session_id,player,origin,observed_ms,first_byte,first_elapsed_ms,match_status,title,duration_ms,base_bpm)
    VALUES(1,1,1,'osc',1,1,0,'incomplete','One',123000,120)`);
  const library = new DatabaseSync(join(root, 'library.sqlite'));
  library.exec(`CREATE TABLE v_library_tracks(id,title,artist,album,duration_ms,bpm_x100,musical_key);
    INSERT INTO v_library_tracks VALUES (1,'One','Artist','First',123000,12000,'C')`);
  library.close();
  const next = openHistory(root, undefined, { info() {}, warn: assert.fail });
  next.observe(1, { 'song/album': 'First' }, undefined, 'a', 100, 1, 10);
  next.observe(1, { 'song/title': 'One', 'song/duration': 123, bpm: 120 }, undefined, 'a', 101, 2, 20);
  assert.equal(db.prepare('SELECT count(*) n FROM track_supplements').get().n, 0);
  next.observe(1, { 'song/bpm': 120 }, undefined, 'a', 102, 3, 30);
  await next.close(200, 40);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 4);
  assert.deepEqual(db.prepare('SELECT artist,effective_artist,album_source FROM v_track_metadata ORDER BY id')
    .all().map(Object.values), [[null,null,null],[null,'Artist','osc']]);
  assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
});
