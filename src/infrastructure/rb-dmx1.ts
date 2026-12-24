import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { MonitorSink } from '../application/lighting-monitor';

const match = { VendorID: 0x2b73, ProductID: 0x0022, PrimaryUsagePage: 0xffa0, PrimaryUsage: 1, Transport: 'USB' };
const run = promisify(execFile);

// Count physical HID devices, not services. Never expose registry IDs to LAN clients.
export function countRbDmx1(ndjson: string): number {
  const devices = new Set<number>();
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    if (row.type !== 'device' || !Object.entries(match).every(([key, value]) => row[key] === value)) continue;
    if (!Number.isSafeInteger(row.IORegistryEntryID)) throw new Error('Missing HID registry ID');
    devices.add(row.IORegistryEntryID);
  }
  return devices.size;
}

export async function readRbDmx1(): Promise<number | 'unavailable'> {
  if (process.platform !== 'darwin') return 'unavailable';
  try {
    const { stdout } = await run('/usr/bin/hidutil', ['list', '--ndjson', '--matching', JSON.stringify(match)], { timeout: 2000 });
    return countRbDmx1(stdout);
  } catch { return 'unavailable'; }
}

// USB HID framing for one DMX512 universe. See docs/rb-dmx1/README.md.
function reports(format: number, payload: Uint8Array) {
  const count = Math.ceil(payload.length / 58);
  return Array.from({ length: count }, (_, index) => {
    const report = new Uint8Array(64);
    const header = new DataView(report.buffer);
    report[1] = format;
    header.setUint16(2, index + 1, true);
    header.setUint16(4, count, true);
    report.set(payload.subarray(index * 58, (index + 1) * 58), 6);
    return report;
  });
}

export function rbDmx1Reports(channels: Uint8Array) {
  if (channels.length !== 512) throw new RangeError('RB-DMX1 requires 512 DMX channels');
  const frame = new Uint8Array(513);
  frame.set(channels, 1); // The DMX start code occupies the first byte.
  return reports(0x11, frame);
}

interface AuthorizedHidSession {
  write(report: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

/** One already authorized device. No device claim or authentication during discovery. */
export class RbDmx1Adapter implements MonitorSink {
  private closing?: Promise<void>;
  private pending: Promise<void> = Promise.resolve();
  private busy = false;

  private constructor(private readonly session: AuthorizedHidSession) {}

  static async open(session: AuthorizedHidSession) {
    try {
      // Timing fields in microseconds, little-endian.
      await session.write(reports(0x10, Uint8Array.of(176, 0, 20, 0, 0, 0, 12, 0))[0]!);
      return new RbDmx1Adapter(session);
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  async send(_universe: number, data: Uint8Array) {
    if (this.closing || this.busy) throw new Error('RB-DMX1 closed or busy');
    const frame = rbDmx1Reports(data);
    this.busy = true;
    try {
      this.pending = this.writeFrame(frame);
      await this.pending;
    } finally { this.busy = false; }
  }

  private async writeFrame(frame: Uint8Array[]) {
    for (const report of frame) await this.session.write(report);
  }

  close() {
    return this.closing ??= this.pending.catch(() => {}).then(() => this.session.close());
  }
}
