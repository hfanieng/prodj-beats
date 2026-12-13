import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionCommandSchema } from '../domain/connection-command';
import { comparePioneerVendor, identifyProDjBeats } from './rb-dmx1-login';
import { checkRbAuthorization, openRbDmx1, probeRbDmx1, rbDmx1Paths } from './rb-dmx1-hid';

const request = Buffer.alloc(64);
request.set([0, 0xf0, 1, 0, 1, 0, 0x11, 2]);

function fixture(inputs = [request]) {
  const writes: Buffer[] = [];
  let closes = 0;
  let shared: boolean | undefined;
  const device = {
    async read() {
      if (!inputs.length) throw new Error('device lost');
      return inputs.shift();
    },
    async write(report: Buffer | number[]) {
      writes.push(Buffer.from(report));
      return report.length;
    },
    async close() { closes++; }
  };
  return { writes, device, closes: () => closes, shared: () => shared,
    open: async (nonExclusive: boolean) => { shared = nonExclusive; return device; } };
}

test('two macOS HID usages and duplicate rows for the same path count once', () => {
  const row = { vendorId: 11123, productId: 34, path: 'a', usagePage: 65440, usage: 1 };
  assert.deepEqual(rbDmx1Paths([row, row, { ...row, usage: 2 }, { ...row, path: undefined },
    { ...row, path: 'b', productId: 99 }, { ...row, path: 'c', usagePage: 1 }]), ['a']);
  assert.deepEqual(rbDmx1Paths([row, { ...row, path: 'b' }]), ['a', 'b']);
});

test('probe ignores idle and malformed reports, never writes and closes on loss', async () => {
  for (const ok of [true, false]) {
    const f = fixture([Buffer.alloc(64), request.subarray(0, 7), ...(ok ? [request] : [])]);
    if (ok) assert.ok(await probeRbDmx1(f.open) > 0);
    else await assert.rejects(probeRbDmx1(f.open), /lost/);
    assert.equal(f.shared(), true);
    assert.equal(f.closes(), 1);
    assert.equal(f.writes.length, 0);
  }
});

test('a browser cannot supply a grant, a raw HID payload or a path', () => {
  assert.equal(connectionCommandSchema.safeParse({ type: 'rb-dmx1-check' }).success, false);
  const type = 'rb-dmx1';
  assert.ok(connectionCommandSchema.safeParse({ type }).success);
  for (const key of ['authorized', 'path', 'payload']) {
    assert.equal(connectionCommandSchema.safeParse({ type, [key]: true }).success, false);
  }
});

test('synthetic authorization exchange precedes timing and DMX, with a separate HID report ID', async () => {
  const confirmation = Buffer.alloc(64, 42);
  const f = fixture([request, confirmation]);
  const adapter = await openRbDmx1(async (channel, received) => {
    assert.deepEqual(received, request);
    assert.equal(f.writes.length, 0);
    const simulation = Buffer.alloc(64);
    simulation[1] = 0xf0;
    await channel.write(simulation);
    return (await channel.read(100))?.equals(confirmation) ?? false;
  }, f.open);
  assert.equal(f.shared(), false);
  await adapter.send(1, new Uint8Array(512).fill(17));
  assert.deepEqual(f.writes.map(bytes => bytes[2]), [0xf0, 0x10, ...Array(9).fill(0x11)]);
  assert.ok(f.writes.every(bytes => bytes.length === 65 && bytes[0] === 0 && bytes[1] === 0));
  await adapter.close();
  assert.equal(f.closes(), 1);
});

test('rejection, invalid output during authorization and truncated writes release the handle', async () => {
  const rejected = fixture();
  await assert.rejects(openRbDmx1(async () => false, rejected.open), /authorization failed/);
  assert.equal(rejected.writes.length, 0);
  assert.equal(rejected.closes(), 1);
  const premature = fixture();
  await assert.rejects(openRbDmx1(async channel => {
    await channel.write(new Uint8Array(64));
    return true;
  }, premature.open), /Only authorization/);
  assert.equal(premature.writes.length, 0);
  assert.equal(premature.closes(), 1);
  const truncated = fixture();
  truncated.device.write = async () => 10;
  await assert.rejects(openRbDmx1(async () => true, truncated.open), /Incomplete/);
  assert.equal(truncated.closes(), 1);
});

test('authorization check closes even after success without configuring timing or output', async () => {
  const f = fixture();
  await checkRbAuthorization(async () => true, f.open);
  assert.deepEqual(f.writes, []);
  assert.equal(f.closes(), 1);
});

test('our identity alone never enables output, even when the interface responds', async () => {
  const reply = Buffer.from(request);
  reply[6] = 0x13;
  const f = fixture([request, reply]);
  await assert.rejects(checkRbAuthorization(identifyProDjBeats, f.open), /Anmeldenachweis/);
  assert.equal(f.writes.length, 2);
  assert.deepEqual(f.writes[0], Buffer.alloc(65));
  const report = f.writes[1]!;
  assert.equal(report.length, 65);
  assert.equal(report[2], 0xf0);
  assert.equal(report[7], 0x12);
  assert.equal(report.subarray(11, 18).toString(), 'solarcs');
  assert.equal(report.subarray(20, 31).toString(), 'ProDJ Beats');
  assert.equal(report[8], 42);
  assert.ok(report.subarray(33, 49).every(value => value < 16));
  assert.equal(f.closes(), 1);
});

test('vendor comparison retains ProDJ Beats and stops before DMX configuration', async () => {
  const reply = Buffer.from(request);
  reply[6] = 0x13;
  const f = fixture([request, reply]);
  await assert.rejects(checkRbAuthorization(comparePioneerVendor, f.open), /Anmeldenachweis/);
  assert.deepEqual(f.writes.map(bytes => bytes[2]), [0, 0xf0]);
  const report = f.writes[1]!;
  assert.equal(report[8], 44);
  assert.equal(report.subarray(11, 20).toString(), 'PioneerDJ');
  assert.equal(report.subarray(22, 33).toString(), 'ProDJ Beats');
  assert.equal(f.closes(), 1);
});
