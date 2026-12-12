import { apeChannels, apeDmxPackets, ApeRateMeter, darkRig } from './ape-ble-dmx';
import type { ApeFixture } from './ape-lights';
import { MONITOR_PATCH } from './lighting-patch';

export const front = MONITOR_PATCH.slice(0, 8);
const size = MONITOR_PATCH[8].startAddress - 1;
const dark = new Uint8Array(size);

export function checkFront(fixtures: ApeFixture[]) {
  const relevant = fixtures.filter(f => f.group === 1 || f.group === null);
  const rows = front.map(({ id, startAddress }) => {
    const matches = relevant.filter(f => f.group === 1 && f.type === 0xa0 && f.startAddress === startAddress);
    return { Position: id, DMX: startAddress, IDs: matches.map(f => f.id).join(', ') || 'fehlt',
      ok: matches.length === 1 };
  });
  return { rows, ready: rows.every(row => row.ok) && relevant.length === front.length };
}

export const steps = [...front.map((spot, index) => ({ spot, index, color: 'Warmweiß', channel: 3 })),
  { spot: front[0], index: 0, color: 'Grün', channel: 1 },
  { spot: front[0], index: 0, color: 'Blau', channel: 2 }
].map(({ spot, index, color, channel }) => {
  const levels = darkRig();
  levels[index][channel] = 100;
  levels[index][4] = 8;
  return { label: `${spot.id} · DMX ${spot.startAddress} · ${color}`, data: apeChannels(levels).slice(0, size) };
});

function gradient(ms: number) {
  const levels = darkRig();
  front.forEach((_, i) => {
    const red = Math.round(50 + 50 * Math.cos(ms * Math.PI / 2000 + i * Math.PI / 4));
    levels[i] = [red, 0, 0, 100 - red, 8];
  });
  return apeChannels(levels).slice(0, size);
}

export async function runFrontTest(sender: number, write: (packet: Uint8Array) => Promise<void>,
  signal: AbortSignal, log: (message: string) => void, now = () => performance.now()) {
  let sequence = 0;
  async function send(data: Uint8Array, cleanup = false) {
    for (const packet of apeDmxPackets(sender, sequence++ & 255, data)) {
      if (!cleanup) signal.throwIfAborted();
      await write(packet);
    }
  }
  signal.throwIfAborted();
  try {
    await send(dark);
    for (const { label, data } of steps) {
      log(label);
      const start = now();
      do { await send(data); } while (now() - start < 2000);
      await send(dark);
    }
    log('Messung · 15 s · Rot ↔ Warmweiß');
    const start = now();
    const meter = new ApeRateMeter(start);
    let frames = 0;
    let end = start;
    let peak = 0;
    do {
      await send(gradient(end - start));
      end = now();
      frames++;
      const rate = meter.complete(end);
      if (rate) peak = rate.peak;
    } while (end - start < 15000);
    signal.throwIfAborted();
    return { frames, seconds: (end - start) / 1000, peak, average: frames * 1000 / (end - start) };
  } finally {
    // Finish with complete zero frames even after a manual interruption.
    await send(dark, true);
    await send(dark, true);
    log('DMX 1–64 · Nullwerte zweimal per BLE bestätigt. Licht am Aufbau prüfen.');
  }
}
