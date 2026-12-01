import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBeatLogger, decodePacket, startOscRecorder } from './record-djay-osc.mjs';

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

test('logs once per beat change, skips paused decks and records every packet', { timeout: 2000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prodj-djay-osc-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const seen = [];
  let receivedBoth;
  const received = new Promise((resolve) => { receivedBoth = resolve; });
  const logger = {
    info(line) {
      if (!line.startsWith('[djay OSC] D')) return;
      seen.push(line);
      if (seen.length === 2) receivedBoth();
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

  assert.equal(seen.length, 2);
  assert.deepEqual(seen, [
    '[djay OSC] D1 · Test artist · Test title · 12.1 · Abschnitt Chorus',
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
  const send = (at, fields, deck = 1) => log.observe(Object.entries(fields).map(([field, value]) => ({
    address: `/djay/turntable${deck}/${field.startsWith('song/') ? field : `playback/${field}`}`, args: [value]
  })), at);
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
    '[djay OSC] D1 · Trackdaten — · 3.1 · Abschnitt Outro · CUE Verse → Outro · Vorlauf — · Δ 0 ms'
  ]);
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
