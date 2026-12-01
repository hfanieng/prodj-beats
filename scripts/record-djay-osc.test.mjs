import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decodePacket, startOscRecorder } from './record-djay-osc.mjs';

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

test('preserves empty segment notifications and redacts song text', () => {
  const segment = '/djay/turntable1/playback/segment/type';
  const title = '/djay/turntable1/song/title';
  assert.deepEqual(decodePacket(message(segment, ',')), [{ address: segment, types: ',', args: [] }]);
  assert.deepEqual(decodePacket(message(title, ',s', oscString('Test title'))), [
    { address: title, types: ',s', args: ['[redacted]'] }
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
      if (!line.includes(' · Beat ')) return;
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
  const sample = (bar, beat) => oscBundle(floatMessage(`${playback}/bar`, bar), floatMessage(`${playback}/beat`, beat));
  const packets = [
    sample(11, 4),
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
  assert.match(seen[0], /Deck 1 · Takt 12 · Beat 1 · Abschnitt "Chorus"$/);
  assert.match(seen[1], /Deck 1 · Takt 12 · Beat 3 · Abschnitt "Chorus"$/);
  const entries = readFileSync(join(root, '.local/djay-osc.ndjson'), 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.deepEqual(entries.map(({ messages }) => messages), packets.map((packet) => decodePacket(packet)));
  await recorder.close();
});
