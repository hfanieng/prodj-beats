import assert from 'node:assert/strict';
import test from 'node:test';
import { checkFront, runFrontTest, steps } from './ape-front-test';

test('front check requires exactly one reported group 1 ApeCoin per address', () => {
  const fixtures = [1, 9, 17, 25, 33, 41, 49, 57].map((startAddress, id) =>
    ({ id, startAddress, type: 0xa0, group: 1, battery: null }));
  assert.ok(checkFront(fixtures).ready);
  assert.equal(checkFront(fixtures.slice(1)).ready, false);
  for (const change of [{ group: 2 }, { startAddress: 9 }, { type: 0x30 }, { startAddress: null }]) {
    assert.equal(checkFront([{ ...fixtures[0], ...change }, ...fixtures.slice(1)]).ready, false);
  }
  for (const startAddress of [1, 65, null]) {
    assert.equal(checkFront([...fixtures, { ...fixtures[0], id: 8, startAddress }]).ready, false);
  }
});

test('front walk lights only one RGBW pair per step at 8 percent', () => {
  assert.deepEqual(steps.map(({ data }) => {
    assert.equal(data.length, 64);
    const pairs = Array.from({ length: 32 }, (_, i) => data[2*i] * 256 + data[2*i+1]);
    assert.deepEqual(pairs.filter(Boolean), [Math.round(0.08 * 65535)]);
    return pairs.findIndex(Boolean) * 2 + 1;
  }), [7, 15, 23, 31, 39, 47, 55, 63, 3, 5]);
});

test('front rate counts four acknowledged writes per frame, excluding walk and cleanup', async () => {
  let ms = 0;
  let writes = 0;
  const packets: Uint8Array[] = [];
  const result = await runFrontTest(1, async data => {
    packets.push(data);
    ms += 10;
    writes++;
  }, new AbortController().signal, () => {}, () => ms);
  assert.deepEqual(result, { frames: 375, seconds: 15, peak: 25, average: 25 });
  assert.equal(writes, (1 + 10 * 51 + 375 + 2) * 4);
  for (let i = 0; i < writes; i += 4) {
    const [announce, a, b, c] = packets.slice(i, i + 4);
    assert.equal(announce[13], 64);
    assert.equal(announce[12], (i / 4) & 255);
    assert.deepEqual([a[6], b[6], c[6], c[7]], [0, 24, 48, 0xa0]);
    const data = [...a.slice(9, 33), ...b.slice(9, 33), ...c.slice(9, 25)];
    if (i === 0 || i >= writes - 8) assert.ok(data.every(value => !value));
    for (let j = 0; j < 64; j += 2) assert.ok(data[j] * 256 + data[j+1] <= 5243);
  }
});

test('cancellation before start stays silent, cancellation mid-frame ends with two dark frames', async () => {
  const abort = new AbortController();
  const packets: Uint8Array[] = [];
  const run = () => runFrontTest(1, async data => {
    packets.push(data);
    if (packets.length === 6) abort.abort();
  }, abort.signal, () => {}, () => 0);
  await assert.rejects(run(), { name: 'AbortError' });
  assert.equal(packets.length, 14);
  for (const packet of packets.slice(6).filter(p => p[1] === 5)) assert.ok(packet.slice(9, 33).every(v => !v));
  await assert.rejects(run(), { name: 'AbortError' });
  assert.equal(packets.length, 14);
});

test('comparison bounds unconfirmed bursts and acknowledges start and both final zero frames', async () => {
  for (const interval of [1, 4, 8] as const) {
    const modes: boolean[] = [];
    let ms = 0;
    const result = await runFrontTest(1, async () => { modes.push(true); ms += 60; },
      new AbortController().signal, () => {}, () => ms, {
        interval, unconfirmed: async () => { modes.push(false); }, pause: async delay => { ms += delay; }
      });
    assert.ok(modes.slice(0, 4).every(Boolean));
    assert.ok(modes.slice(-8).every(Boolean));
    const gradient = modes.slice(4, -8);
    assert.equal(gradient.length, result.frames * 4);
    assert.equal(gradient.length % interval, 0);
    assert.ok(gradient.every((confirmed, i) => confirmed === ((i + 1) % interval === 0)));
    assert.ok(result.seconds >= 15);
  }
});

test('failed unconfirmed write still attempts two fully confirmed zero frames', async () => {
  const packets: Uint8Array[] = [];
  await assert.rejects(runFrontTest(1, async p => { packets.push(p); }, new AbortController().signal,
    () => {}, undefined, { interval: 4, unconfirmed: async () => { throw Error('failed'); }, pause: async () => {} }), /failed/);
  assert.equal(packets.length, 12);
  for (const packet of packets.filter(p => p[1] === 5)) assert.ok(packet.slice(9, 33).every(v => !v));
});

test('full rig requires the split patch and confirms dark frames and each fifth packet', async () => {
  const fixtures = Array.from({ length: 12 }, (_, id) => ({
    id, startAddress: 8 * id + 1, group: id < 8 ? 1 : 2, type: 0xa0, battery: null
  }));
  assert.ok(checkFront(fixtures, true).ready);
  assert.equal(checkFront(fixtures.slice(0, 11), true).ready, false);
  fixtures[8].group = 1;
  assert.equal(checkFront(fixtures, true).ready, false);
  const packets: { data: Uint8Array; ack: boolean }[] = [];
  let ms = 0;
  const result = await runFrontTest(1, async data => { packets.push({ data, ack: true }); ms += 100; },
    new AbortController().signal, () => {}, () => ms, {
      full: true, unconfirmed: async data => { packets.push({ data, ack: false }); }
    });
  assert.equal(result.frames, 150);
  const observed = new Set<number>();
  for (let i = 0; i < packets.length; i += 5) {
    const frame = packets.slice(i, i + 5);
    assert.equal(frame[0].data[13], 96);
    const bytes = frame.slice(1).flatMap(p => [...p.data.slice(9, 33)]);
    const dark = !bytes.some(Boolean);
    assert.deepEqual(frame.map(p => p.ack), [dark, dark, dark, dark, true]);
    if (i === 0 || i >= packets.length - 10) assert.ok(dark);
    if (!dark && bytes.filter(Boolean).length === 2) observed.add(bytes.findIndex(Boolean));
  }
  assert.deepEqual([...observed], [6, 14, 22, 30, 38, 46, 54, 62, 70, 78, 86, 94, 2, 4]);
});
