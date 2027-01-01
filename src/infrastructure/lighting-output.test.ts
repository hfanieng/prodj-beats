import assert from 'node:assert/strict';
import test from 'node:test';
import { LightingOutput } from './lighting-output';
import type { ArtNetDestination } from './art-net';
import { LightingMonitor } from '../application/lighting-monitor';
import type { EventObserver } from '../application/event-source';
import { fixtureEvents } from './fixtures';
import { decodeMonitorUniverse, type LightingPatch } from '../domain/lighting-patch';
import { DmxControl } from '../application/dmx-control';
import type { RGBW } from '../domain/light-output';
import { outputPreview } from '../application/lighting-preview';

const config = { ARTNET_SHOWTEC_ENABLED: 'true', ARTNET_SHOWTEC_ADDRESS: '192.0.2.19', ARTNET_LOCAL_ADDRESS: '192.0.2.10' };
function harness() {
  const opened: ArtNetDestination[] = [];
  const sent: { target: number; universe: number; data: Uint8Array }[] = [];
  const closed: number[] = [];
  const open = async (destination: ArtNetDestination) => {
    const target = opened.push(destination) - 1;
    return { send: async (universe: number, data: Uint8Array) => { sent.push({ target, universe, data: data.slice() }); },
      close: async () => { closed.push(target); } };
  };
  return { opened, sent, closed, open };
}

test('hardware is disabled by default and only exact opt-in can open a LAN sink', async () => {
  for (const enabled of [undefined, '', 'false', 'TRUE', '1']) {
    const h = harness();
    const output = await LightingOutput.open({ ...config, ARTNET_SHOWTEC_ENABLED: enabled }, h.open);
    await output.send(0, new Uint8Array(512));
    await output.close();
    assert.equal(h.opened.length, 1);
    assert.equal(h.opened[0]!.address, '127.0.0.1');
    assert.equal(h.sent.length, 1);
    assert.equal(output.status().state, 'disabled');
    assert.equal(output.status().lastFrame, null);
  }
});

test('enabled Showtec uses Universe 1 with identical bytes, ephemeral source port and accurate status', async () => {
  const h = harness();
  const output = await LightingOutput.open(config, h.open);
  assert.equal(output.status().state, 'ready');
  assert.deepEqual(h.opened[1], { address: config.ARTNET_SHOWTEC_ADDRESS, localAddress: config.ARTNET_LOCAL_ADDRESS, localPort: 0 });
  const data = new Uint8Array(512); data[0] = 127; data[63] = 255;
  await output.send(0, data);
  assert.deepEqual(h.sent.map(s => [s.target, s.universe]), [[0, 0], [1, 1]]);
  assert.deepEqual(h.sent[1]!.data, data);
  assert.equal(output.status().sentFrames, 1);
  assert.equal(output.status().state, 'sending');
  assert.ok(output.status().lastSentMs);
  assert.deepEqual(output.status().lastFrame, decodeMonitorUniverse(h.sent[1]!.data));
  assert.deepEqual(output.status().lastFrame![0]!.values, [32512, 0, 0, 0]);
  assert.deepEqual(output.status().lastFrame![7]!.values, [0, 0, 0, 255]);
  const copy = output.status(); copy.state = 'error';
  copy.lastFrame![0]!.id = 'mutated';
  assert.equal(output.status().state, 'sending');
  assert.equal(output.status().lastFrame![0]!.id, 'L1');
  await output.send(0, new Uint8Array(512)); // Shutdown blackout follows the same route.
  assert.ok(h.sent.at(-1)!.data.every(byte => byte === 0));
  assert.ok(output.status().lastFrame!.every(fixture => fixture.values.every(value => value === 0)));
  await output.close(); await output.close();
  assert.deepEqual(h.closed.sort(), [0, 1]);
  await assert.rejects(output.send(0, data), /closed/);
});

test('runtime selection changes device and universe, blacking out the old destination and preserving loopback', async () => {
  const h = harness();
  const output = await LightingOutput.open({}, h.open);
  const localAddress = '192.0.2.10';
  const data = new Uint8Array(512).fill(40);
  assert.equal(await output.select({ device: 'A', address: '192.0.2.19', universe: 7, localAddress }), true);
  await output.send(0, data);
  assert.equal(await output.select({ device: 'B', address: '192.0.2.20', universe: 19, localAddress }), true);
  await output.send(0, data);
  assert.equal(await output.select(null), true);
  await output.send(0, data);
  assert.deepEqual(h.sent.map(({target, universe, data}) => [target, universe, data[0]]),
    [[0, 0, 40], [1, 7, 40], [1, 7, 0], [0, 0, 40], [2, 19, 40], [2, 19, 0], [0, 0, 40]]);
  assert.deepEqual(h.closed, [1, 2]);
  assert.equal(output.status().address, null);
  assert.equal(output.status().state, 'disabled');
  await output.close();
});

test('two Art-Net outputs isolate equal slot addresses and leave older fixtures on the primary output', async t => {
  const h = harness();
  const control = new DmxControl([
    { id: 'L1', startAddress: 1, universe: 1 },
    { id: 'R1', startAddress: 1, universe: 0 },
    { id: 'L2', startAddress: 9 }
  ]);
  const output = await LightingOutput.open({}, h.open, undefined, () => control.patch);
  t.after(() => output.close());
  const primary = { device: 'Primary', address: '192.0.2.19', universe: 1, localAddress: '192.0.2.10' };
  const secondary = { ...primary, device: 'Secondary', address: '192.0.2.20', universe: 0 };
  assert.equal(await output.select([primary, { ...secondary, universe: 1 }]), false);
  assert.equal(await output.select([primary, secondary]), true);
  const scene = { spots: [
    { id: 'L1', color: [1, 0, 0, 0] as const, intensity: 1 },
    { id: 'R1', color: [0, 1, 0, 0] as const, intensity: 1 },
    { id: 'L2', color: [0, 0, 1, 0] as const, intensity: 1 }
  ] };
  await output.sendPatch(0, patch => control.frame(() => scene, patch));
  assert.deepEqual(h.sent.map(({ target, universe }) => [target, universe]), [[0, 0], [1, 1], [2, 0]]);
  assert.deepEqual([...h.sent[1].data.subarray(0, 16)], [255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0]);
  assert.deepEqual([...h.sent[2].data.subarray(0, 16)], [0, 0, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const preview = outputPreview(output.status());
  assert.equal(preview.source, 'sent');
  assert.equal(output.status().sentFrames, 2);
  assert.equal(output.status().secondaryTarget?.universe, 0);
  assert.equal(await output.select(null), true);
  assert.deepEqual(h.sent.slice(-2).map(({ universe, data }) => [universe, data.every(byte => byte === 0)]), [[1, true], [0, true]]);
});

test('failure to open a second output leaves the previous selection live', async t => {
  const h = harness();
  const output = await LightingOutput.open(config, destination => destination.address === '192.0.2.20'
    ? Promise.reject(new Error('bind failed')) : h.open(destination));
  t.after(() => output.close());
  const primary = { device: 'Primary', address: '192.0.2.19', universe: 1, localAddress: '192.0.2.10' };
  assert.equal(await output.select([primary, { ...primary, address: '192.0.2.20', universe: 0 }]), false);
  await output.send(0, new Uint8Array(512).fill(123));
  assert.deepEqual(h.closed, [2]);
  assert.deepEqual(h.sent.map(({ target, universe, data }) => [target, universe, data[0]]), [[0, 0, 123], [1, 1, 123]]);
});

test('invalid hardware configuration never opens a LAN socket, preserving loopback', async () => {
  for (const address of ['', 'localhost', '127.0.0.1', '0.0.0.0', '255.255.255.255', '224.0.0.1']) {
    const h = harness();
    const output = await LightingOutput.open({ ...config, ARTNET_SHOWTEC_ADDRESS: address }, h.open);
    assert.equal(output.status().state, 'error');
    assert.equal(h.opened.length, 1);
    await output.send(0, new Uint8Array(512));
    assert.equal(h.sent.length, 1);
    await output.close();
  }
});

test('hardware bind/send failures are visible, fail closed and do not stop local monitoring', async () => {
  for (const phase of ['open', 'send']) {
    const h = harness();
    const output = await LightingOutput.open(config, async destination => {
      if (destination.address === '127.0.0.1') return h.open(destination);
      if (phase === 'open') throw new Error('bind failed');
      return { send: async () => { throw new Error('send failed'); }, close: async () => {} };
    });
    if (phase === 'send') await assert.rejects(output.send(0, new Uint8Array(512)), /\[Showtec\] send failed/);
    assert.equal(output.status().state, 'error');
    assert.equal(output.status().sentFrames, 0);
    assert.equal(output.status().lastFrame, null);
    await output.send(0, new Uint8Array(512));
    assert.equal(h.sent.length, phase === 'send' ? 2 : 1);
    await output.close();
  }
});

test('shared monitor routes live frames, disconnect and shutdown blackout to Showtec Universe 1', async () => {
  const h = harness();
  const output = await LightingOutput.open(config, h.open);
  let observer!: EventObserver;
  let now = 0;
  const monitor = new LightingMonitor({ subscribe(value) { observer = value; return () => {}; } }, output, () => now);
  for (const event of fixtureEvents) {
    observer.event(event);
    now += 20;
    await monitor.tick();
  }
  assert.ok(h.sent.some(frame => frame.target === 1 && frame.data.some(byte => byte > 0)));
  for (let i = 0; i < h.sent.length; i += 2) {
    assert.equal(h.sent[i + 1]!.universe, 1);
    assert.deepEqual(h.sent[i]!.data, h.sent[i + 1]!.data);
  }
  observer.status('offline');
  await monitor.tick();
  assert.ok(h.sent.at(-1)!.data.every(byte => byte === 0));
  await monitor.close();
  assert.ok(h.sent.at(-1)!.data.every(byte => byte === 0));
  assert.equal(output.status().state, 'closed');
});

test('a failed loopback send does not suppress the Showtec frame', async () => {
  const h = harness();
  const output = await LightingOutput.open(config, async destination => {
    if (destination.address === '127.0.0.1') return { send: async () => { throw new Error('monitor failed'); }, close: async () => {} };
    return h.open(destination);
  });
  await assert.rejects(output.send(0, new Uint8Array(512)), /\[Protokol\] monitor failed/);
  assert.equal(h.sent[0]!.universe, 1);
  assert.equal(output.status().state, 'sending');
  assert.deepEqual(output.monitorStatus(), { lastFrame: null, failed: true });
  await output.close();
});

test('one sender switches modes, applies spot and group levels and honors blackout in both modes', async () => {
  const h = harness();
  const output = await LightingOutput.open(config, h.open);
  const control = new DmxControl();
  let observer!: EventObserver;
  const monitor = new LightingMonitor({ subscribe(value) { observer = value; return () => {}; } }, output, () => 0, control);
  const latest = () => {
    const monitorFrame = h.sent.at(-2)!;
    const hardwareFrame = h.sent.at(-1)!;
    assert.deepEqual([monitorFrame.universe, hardwareFrame.universe], [0, 1]);
    assert.deepEqual(monitorFrame.data, hardwareFrame.data);
    assert.deepEqual(output.monitorStatus().lastFrame, decodeMonitorUniverse(monitorFrame.data));
    return monitorFrame.data;
  };
  assert.equal(control.apply({ type: 'level', target: 'L1', parameter: 'red', value: 100 }), false);
  for (const event of fixtureEvents) {
    observer.event(event);
    await monitor.tick();
    if (latest().some(value => value > 0)) break;
  }
  const automatic = latest();
  assert.ok(automatic.some(value => value > 0));
  control.apply({ type: 'blackout', value: true });
  await monitor.tick();
  assert.ok(latest().every(value => value === 0));
  control.apply({ type: 'mode', value: 'manual' });
  control.apply({ type: 'level', target: 'left', parameter: 'green', value: 100 });
  control.apply({ type: 'level', target: 'left', parameter: 'intensity', value: 50 });
  control.apply({ type: 'level', target: 'L1', parameter: 'blue', value: 100 });
  control.apply({ type: 'master', value: 50 });
  await monitor.tick();
  assert.ok(latest().every(value => value === 0));
  control.apply({ type: 'blackout', value: false });
  await monitor.tick();
  const manual = latest();
  assert.deepEqual([...manual.subarray(0, 8)], [0, 0, 64, 0, 64, 0, 0, 0]);
  assert.deepEqual([...manual.subarray(8, 16)], [0, 0, 64, 0, 0, 0, 0, 0]);
  assert.ok(manual.slice(32).every(value => value === 0));
  observer.status('offline');
  await monitor.tick();
  assert.deepEqual(latest(), manual);
  control.apply({ type: 'mode', value: 'automatic' });
  await monitor.tick();
  assert.ok(latest().every(value => value === 0));
  control.apply({ type: 'mode', value: 'manual' });
  await monitor.tick();
  assert.deepEqual(latest(), manual);
  await monitor.close();
  assert.ok(latest().every(value => value === 0));
});

test('reports both destinations when loopback and Showtec fail on the same frame', async () => {
  const output = await LightingOutput.open(config, async ({ address }) => ({
    send: async () => { throw new Error(`send failed to ${address}`); }, close: async () => {}
  }));
  await assert.rejects(output.send(0, new Uint8Array(512)), {
    name: 'AggregateError', message: `[Protokol] send failed to 127.0.0.1\n[Showtec] send failed to ${output.status().address}`
  });
  await output.close();
});

test('failed sends retain the last successful payload instead of publishing attempted values', async () => {
  let fail = false;
  const output = await LightingOutput.open(config, async () => ({
    send: async (universe: number) => { if (fail && universe === 1) throw new Error('UDP failure'); }, close: async () => {}
  }));
  const first = new Uint8Array(512); first[0] = 1; first[1] = 2;
  await output.send(0, first);
  const previous = output.status();
  fail = true;
  await assert.rejects(output.send(0, new Uint8Array(512).fill(255)), /UDP failure/);
  assert.deepEqual(output.status().lastFrame, previous.lastFrame);
  assert.equal(output.status().lastSentMs, previous.lastSentMs);
  assert.equal(output.status().sentFrames, 1);
  assert.equal(output.status().state, 'error');
  await output.close();
});

test('USB unavailable or authorization denied keeps Art-Net live without a blackout', async () => {
  for (const openUsb of [undefined, async () => { throw new Error('denied'); }]) {
    const h = harness();
    const out = await LightingOutput.open(config, h.open, openUsb);
    const frame = new Uint8Array(512).fill(77);
    await out.send(0, frame);
    assert.equal(await out.select('rb-dmx1'), false);
    await out.send(0, frame);
    assert.equal(out.status().transport, 'art-net');
    assert.equal(out.status().state, 'sending');
    assert.deepEqual(h.sent.map(s => s.data[0]), [77, 77, 77, 77]);
    assert.deepEqual(h.closed, []);
    await out.close();
  }
});

test('switches from Art-Net to USB and back, preserving loopback and blacking out each old sink', async () => {
  const h = harness();
  const frames: Uint8Array[] = [];
  let closed = 0;
  const out = await LightingOutput.open(config, h.open, async () => ({
    async send(_, frame) { frames.push(frame.slice()); }, async close() { closed++; }
  }));
  const frame = new Uint8Array(512).fill(51);
  await out.send(0, frame);
  assert.equal(await out.select('rb-dmx1'), true);
  assert.equal(out.status().transport, 'usb');
  assert.equal(out.status().address, null);
  assert.equal(await out.select('rb-dmx1'), true);
  await out.send(0, frame);
  assert.equal(out.status().sentFrames, 1);
  assert.equal(await out.select({ device: 'Node', address: '192.0.2.19', universe: 7, localAddress: '192.0.2.10' }), true);
  await out.send(0, frame);
  assert.deepEqual(frames, [frame, new Uint8Array(512)]);
  assert.equal(closed, 1);
  assert.deepEqual(h.sent.map(s => [s.universe, s.data[0]]), [[0, 51], [1, 51], [1, 0], [0, 51], [0, 51], [7, 51]]);
  assert.equal(out.status().transport, 'art-net');
  await out.close();
});

test('SpotOne outputs fixed front positions only on its Art-Net universe, including blackout and disable', async () => {
  const h = harness();
  const patch: LightingPatch = [
    { id: 'L1', universe: 1, startAddress: 1 },
    { id: 'MH1', universe: 0, startAddress: 1, sourceId: 'L1', spotOneAim: { pan: 0x1829, tilt: 0x3a4b } },
    { id: 'MH2', universe: 0, startAddress: 12, sourceId: 'L1', spotOneAim: { pan: 0x4567, tilt: 0x2468 } }
  ];
  const output = await LightingOutput.open({}, h.open, undefined, () => patch);
  const localAddress = '192.0.2.10';
  await output.select([
    { device: 'ApeLights', address: '192.0.2.19', universe: 1, localAddress },
    { device: 'SpotOne', address: '192.0.2.20', universe: 0, localAddress }
  ]);
  const control = new DmxControl(patch);
  const send = (at: number, phrase?: string, color: RGBW = [0, 0, 1, 0], intensity = 1) =>
    output.sendPatch(0, assigned => control.frame(() => ({
      phrase, spots: [{ id: 'L1', color, intensity }]
    }), assigned, at));
  const delivered = (target: number) => h.sent.filter(frame => frame.target === target).at(-1)!;
  await send(0);
  assert.equal(delivered(2).data[7], 0);
  await send(260);
  assert.equal(delivered(2).data[7], 128);
  await send(520);
  const first = delivered(1);
  const second = delivered(2);
  assert.equal(first.universe, 1);
  assert.equal(second.universe, 0);
  assert.deepEqual([...first.data.slice(0, 8)], [0, 0, 0, 0, 255, 255, 0, 0]);
  const poses = [[0x18, 0x29, 0x3a, 0x4b], [0x45, 0x67, 0x24, 0x68]];
  const bytes = (level: number, color = 35, gobo = 0) => poses.flatMap(aim => [...aim, color, gobo, 0, level, 0, 0, 0]);
  assert.deepEqual([...second.data.slice(0, 22)], bytes(255));
  assert.deepEqual(output.status().lastFrame?.slice(-2).map(row => row.values), [[0, 0, 0, 65535], [0, 0, 0, 65535]]);

  assert.deepEqual(output.status().lastFrame?.slice(-2).map(row => row.spotOne),
    [{ color: 35, gobo: 0, dimmer: 255, pan: 0x1829, tilt: 0x3a4b }, { color: 35, gobo: 0, dimmer: 255, pan: 0x4567, tilt: 0x2468 }]);
  control.apply({ type: 'master', value: 50 });
  await send(530, 'chorus', [1, 0, 0, 0]);
  assert.deepEqual([...h.sent.filter(frame => frame.target === 2).at(-1)!.data.slice(0, 22)], bytes(128, 15, 24));
  await send(755, undefined, [1, 0, 0, 0], 0);
  assert.deepEqual([...delivered(1).data.slice(0, 8)], Array(8).fill(0));
  assert.deepEqual([...delivered(2).data.slice(0, 22)], bytes(96, 15, 24));
  control.apply({ type: 'blackout', value: true });
  await send(760);
  assert.deepEqual([...delivered(2).data.slice(0, 22)], bytes(0, 5));
  control.apply({ type: 'blackout', value: false });
  await send(765);
  assert.deepEqual([...delivered(2).data.slice(0, 22)], bytes(0, 5));
  await output.select(null);
  assert.deepEqual([...h.sent.filter(frame => frame.target === 2).at(-1)!.data.slice(0, 22)], bytes(0, 5));
  await output.close();
});

test('automatic SpotOne sweep traverses only the calibrated range and dims the four trusses independently of the heads', async () => {
  const h = harness();
  const active: LightingPatch = [
    { id: 'L1', universe: 1, startAddress: 1 },
    { id: 'MH1', universe: 0, startAddress: 1, sourceId: 'L1', spotOneAim: { pan: 0, tilt: 32768, lowerTilt: 0, panTarget: 4096 } },
    { id: 'MH2', universe: 0, startAddress: 12, sourceId: 'L1', spotOneAim: { pan: 111, tilt: 10000, lowerTilt: 26000, panTarget: 17 } },
    { id: 'Fixed', universe: 0, startAddress: 23, sourceId: 'L1', spotOneAim: { pan: 1, tilt: 2 } }
  ];
  const output = await LightingOutput.open({}, h.open, undefined, () => active);
  const localAddress = '192.0.2.10';
  assert.equal(await output.select([
    { device: 'ApeLights', address: '192.0.2.19', universe: 1, localAddress },
    { device: 'SpotOne', address: '192.0.2.20', universe: 0, localAddress }
  ]), true);
  const control = new DmxControl(active);
  const send = (at: number, phrase: string, beatWithinBar: number) => output.sendPatch(0, (patch, axes) =>
    control.frame(() => ({ phrase, beatWithinBar, status: 'synced',
      spots: [{ id: 'L1', color: [1, 0, 0, 0], intensity: 1 },
        { id: 'B1', color: [1, 0, 0, 0], intensity: 0 },
        { id: 'B2', color: [0, 0, 1, 0], intensity: 0 }] }), patch, at, axes));
  const delivered = (target: number) => h.sent.filter(frame => frame.target === target).at(-1)!.data;
  const moving = () => output.status().lastFrame?.slice(1).map(row => row.spotOne?.tilt);
  const wheels = (color: number, gobo: number, dimmer: number) => {
    for (const offset of [0, 11]) {
      assert.deepEqual([...delivered(2).slice(offset + 4, offset + 11)], [color, gobo, 0, dimmer, 0, 0, 0]);
    }
  };
  await send(0, 'verse-1', 1);
  assert.equal(delivered(1)[0], 255);
  await send(1000, 'chorus', 2);
  wheels(5, 0, 0);
  assert.equal(delivered(1)[0], 255);
  await send(2000, 'chorus', 1);
  assert.deepEqual(moving(), [32768, 10000, 2]);
  assert.equal(delivered(1)[0], 255);
  await send(2500, 'chorus', 1);
  assert.equal(delivered(1)[0], 147);
  assert.deepEqual(moving(), [32768, 10000, 2]);
  await send(3000, 'chorus', 1);
  assert.equal(delivered(1)[0], 38);
  assert.equal(delivered(2)[7], 0);
  await send(3500, 'chorus', 1);
  assert.ok(delivered(2)[7]! > 0 && delivered(2)[7]! < 89);
  assert.equal(delivered(1)[0], 38);
  await send(4000, 'chorus', 1);
  wheels(15, 12, 89);
  assert.deepEqual([delivered(2)[7], delivered(2)[18], delivered(2)[29]], [89, 89, 0]);
  assert.deepEqual([delivered(2)[0], delivered(2)[1], delivered(2)[11], delivered(2)[12]], [0, 0, 0, 111]);

  await send(7000, 'chorus', 1);
  assert.deepEqual(moving(), [16384, 18000, 2]);
  wheels(35, 20, 0);
  await send(8000, 'chorus', 1);
  wheels(35, 20, 89);
  await send(11000, 'chorus', 1);
  assert.deepEqual(moving(), [0, 26000, 2]);
  wheels(15, 28, 0);
  await send(12000, 'chorus', 1);
  wheels(15, 28, 89);
  await send(15000, 'verse-2', 1);
  assert.deepEqual(moving(), [16384, 18000, 2]);
  wheels(35, 12, 0);
  await send(16000, 'verse-2', 1);
  wheels(35, 12, 89);
  assert.equal(delivered(1)[0], 38);
  await send(18500, 'verse-2', 1);
  assert.ok(delivered(2)[7]! > 0 && delivered(2)[7]! < 89);
  assert.equal(delivered(1)[0], 38);
  await send(19000, 'verse-2', 1);
  assert.equal(delivered(1)[0], 38);
  await send(19500, 'verse-2', 1);
  assert.equal(delivered(1)[0], 147);
  await send(20000, 'verse-2', 1);
  wheels(5, 0, 0);
  assert.deepEqual(moving(), [32768, 10000, 2]);
  assert.equal(delivered(1)[0], 255);

  await send(20050, 'drop', 1);
  await send(22050, 'drop', 1);
  control.apply({ type: 'blackout', value: true });
  await send(22100, 'drop', 1);
  assert.deepEqual([delivered(2)[7], delivered(2)[18], delivered(2)[29]], [0, 0, 0]);

  assert.equal(await output.select({ device: 'ApeLights', address: '192.0.2.19', universe: 1, localAddress }), true);
  control.apply({ type: 'blackout', value: false });
  await send(23000, 'chorus', 1);
  assert.equal(delivered(3)[0], 255);
  await output.close();
});

test('Pan and fixed Gobo changes are emitted only for fixtures with an applied Pan target', async () => {
  const h = harness();
  const active: LightingPatch = [
    { id: 'L1', universe: 1, startAddress: 1 },
    { id: 'MH1', universe: 0, startAddress: 1, sourceId: 'L1', spotOneAim: { pan: 0, tilt: 32768, panTarget: 4096, panTilt: 16384 } },
    { id: 'MH2', universe: 0, startAddress: 12, sourceId: 'L1', spotOneAim: { pan: 111, tilt: 10000, panTarget: 17 } },
    { id: 'Fixed', universe: 0, startAddress: 23, sourceId: 'L1', spotOneAim: { pan: 1, tilt: 2 } }
  ];
  const output = await LightingOutput.open({}, h.open, undefined, () => active);
  const localAddress = '192.0.2.10';
  assert.equal(await output.select([
    { device: 'ApeLights', address: '192.0.2.19', universe: 1, localAddress },
    { device: 'SpotOne', address: '192.0.2.20', universe: 0, localAddress }
  ]), true);
  const control = new DmxControl(active);
  const send = (at: number, beatWithinBar = 1) => output.sendPatch(0, (patch, axes) =>
    control.frame(() => ({ phrase: 'bridge', beatWithinBar, status: 'synced',
      spots: [{ id: 'L1', color: [1, 0, 0, 0], intensity: 1 }] }), patch, at, axes));
  await send(1000, 2);
  assert.equal(h.sent.filter(frame => frame.target === 1).at(-1)?.data[0], 255);

  await send(2000);
  await send(5000);
  assert.deepEqual([...h.sent.filter(frame => frame.target === 2).at(-1)!.data.slice(0, 8)],
    [0, 0, 96, 0, 5, 0, 0, 0]);

  for (const [at, firstPan, secondPan, color, gobo, level] of [
    [7000, 0, 111, 35, 12, 0], [11000, 2048, 64, 75, 20, 0],
    [13000, 3496, 31, 75, 20, 89], [15000, 4096, 17, 35, 28, 0], [19000, 2048, 64, 75, 12, 0]
  ] as const) {
    await send(at);
    const primary = h.sent.filter(frame => frame.target === 1).at(-1)!.data;
    const heads = h.sent.filter(frame => frame.target === 2).at(-1)!.data;
    assert.equal(primary[0], 38);
    assert.deepEqual([...heads.slice(0, 11)], [firstPan >> 8, firstPan & 255, 64, 0, color, gobo, 0, level, 0, 0, 0]);
    assert.deepEqual([...heads.slice(11, 22)], [0, secondPan, 39, 16, at === 7000 ? 5 : color, at === 7000 ? 0 : gobo, 0, level, 0, 0, 0]);
    assert.deepEqual([...heads.slice(22, 33)], [0, 1, 0, 2, 5, 0, 0, 0, 0, 0, 0]);
    assert.equal(output.status().lastFrame?.find(row => row.id === 'MH1')?.spotOne?.pan, firstPan);
  }
  await send(23000);
  assert.equal(h.sent.filter(frame => frame.target === 2).at(-1)?.data[7], 0);
  await send(28000);
  assert.equal(output.status().lastFrame?.find(row => row.id === 'MH1')?.spotOne?.pan, 0);
  assert.equal(h.sent.filter(frame => frame.target === 1).at(-1)?.data[0], 255);
  await output.close();
});
