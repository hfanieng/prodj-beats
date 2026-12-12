import { apeChannels, apeDmxPackets, apeNeedsResponse, ApeRateMeter, darkRig } from './ape-ble-dmx';
import type { ApeFixture } from './ape-lights';
import { MONITOR_PATCH } from './lighting-patch';

export const front = MONITOR_PATCH.slice(0, 8);
const size = MONITOR_PATCH[8].startAddress - 1;
const fullSize = apeChannels(darkRig()).length;

export function checkFront(fixtures: ApeFixture[], full = false) {
  const patch = full ? MONITOR_PATCH : front;
  const relevant = full ? fixtures : fixtures.filter(f => f.group === 1 || f.group === null);
  const rows = patch.map(({ id, startAddress }, index) => {
    const group = index < front.length ? 1 : 2;
    const matches = relevant.filter(f => f.group === group && f.type === 0xa0 && f.startAddress === startAddress);
    return { Position: id, Gruppe: group, DMX: startAddress, IDs: matches.map(f => f.id).join(', ') || 'fehlt',
      ok: matches.length === 1 };
  });
  return { rows, ready: rows.every(row => row.ok) && relevant.length === patch.length };
}

function makeSteps(patch: typeof MONITOR_PATCH, length: number) {
  return [...patch.map((spot, index) => ({ spot, index, color: 'Warmweiß', channel: 3 })),
    { spot: front[0], index: 0, color: 'Grün', channel: 1 },
    { spot: front[0], index: 0, color: 'Blau', channel: 2 }
  ].map(({ spot, index, color, channel }) => {
    const levels = darkRig();
    levels[index][channel] = 100;
    levels[index][4] = 8;
    return { label: `${spot.id} · DMX ${spot.startAddress} · ${color}`, data: apeChannels(levels).slice(0, length) };
  });
}
export const steps = makeSteps(front, size);
export const fullSteps = makeSteps(MONITOR_PATCH, fullSize);

function gradient(ms: number, full: boolean) {
  const levels = darkRig();
  (full ? MONITOR_PATCH : front).forEach((_, i) => {
    const red = Math.round(50 + 50 * Math.cos(ms * Math.PI / 2000 + i * Math.PI / 4));
    levels[i] = [red, 0, 0, 100 - red, 8];
  });
  return apeChannels(levels).slice(0, full ? fullSize : size);
}

type Write = (packet: Uint8Array) => Promise<void>;
export const intervals = [1, 4, 8] as const;

export async function runFrontTest(sender: number, write: Write,
  signal: AbortSignal, log: (message: string) => void, now = () => performance.now(),
  mode?: { full: true; unconfirmed: Write } | { interval: typeof intervals[number]; unconfirmed: Write; pause: (ms: number) => Promise<void> }) {
  const full = !!mode && 'full' in mode;
  const comparison = mode && 'interval' in mode ? mode : undefined;
  const dark = new Uint8Array(full ? fullSize : size);
  let sequence = 0;
  let writes = 0;
  async function send(data: Uint8Array, cleanup = false, measuring = false) {
    const packets = apeDmxPackets(sender, sequence++ & 255, data);
    for (const [index, packet] of packets.entries()) {
      if (!cleanup) signal.throwIfAborted();
      if (full && !apeNeedsResponse(data, index, packets.length)) {
        await mode.unconfirmed(packet);
      } else if (measuring && comparison && ++writes % comparison.interval !== 0) {
        await comparison.unconfirmed(packet);
      } else {
        await write(packet);
      }
    }
  }
  signal.throwIfAborted();
  try {
    await send(dark);
    for (const { label, data } of comparison ? [] : full ? fullSteps : steps) {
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
    let sustained: number | null = null;
    do {
      await send(gradient(end - start, full), false, true);
      // Space the two frames in a pair. Always end on an acknowledged write.
      if (comparison && writes % comparison.interval !== 0) await comparison.pause(20);
      end = now();
      frames++;
      const rate = meter.complete(end);
      if (rate) {
        peak = rate.peak;
        if (full && sustained === null && rate.sustained !== null) {
          sustained = rate.sustained;
          log(`Ø 10 s ${sustained.toFixed(2)} Hz`);
        }
      }
    } while (end - start < 15000 || (comparison && writes % comparison.interval !== 0));
    signal.throwIfAborted();
    return { frames, seconds: (end - start) / 1000, peak, average: frames * 1000 / (end - start) };
  } finally {
    // Finish with complete zero frames even after a manual interruption.
    await send(dark, true);
    await send(dark, true);
    log(`DMX 1–${dark.length} · Nullwerte zweimal per BLE bestätigt. Licht am Aufbau prüfen.`);
  }
}
