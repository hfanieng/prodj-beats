import { z } from 'zod';
import { APE_LABS_RGBW_16, encodeApeLabsRgbw16 } from './fixture-profile';
import { MONITOR_PATCH } from './lighting-patch';

const percent = z.int().min(0).max(100);
export const apeLevels = z.array(z.tuple([percent, percent, percent, percent, percent])).length(MONITOR_PATCH.length);
export type ApeLevels = z.infer<typeof apeLevels>;
export const darkRig = (): ApeLevels => MONITOR_PATCH.map(() => [0, 0, 0, 0, 10]);

export function apeChannels(levels: ApeLevels) {
  const channels = new Uint8Array(MONITOR_PATCH.length * APE_LABS_RGBW_16.channelCount);
  MONITOR_PATCH.forEach(({ startAddress }, index) => {
    const [red, green, blue, white, dimmer] = levels[index];
    // The ApeCoin manual lists RGBW, while the existing Maxi encoder packs RBGW.
    const bytes = encodeApeLabsRgbw16({
      color: [red / 100, green / 100, blue / 100, white / 100], intensity: dimmer / 100
    });
    const greenPair = bytes.slice(4, 6);
    bytes.copyWithin(4, 2, 4);
    bytes.set(greenPair, 2);
    channels.set(bytes, startAddress - 1);
  });
  return channels;
}

function packet(channel: number, payload: number[], seed: number) {
  const radio = new Uint8Array(32);
  radio.set(payload);
  radio[31] = radio.reduce((sum, byte) => sum + byte, seed) & 0xff;
  return Uint8Array.of(0x59, channel, ...radio);
}

// CONNECT 3.8.4, group 1 without pairing. The sender is the CONNECT, never a fixture.
export function apeDmxPackets(sender: number, sequence: number, channels: Uint8Array) {
  if (!Number.isInteger(sender) || sender < 1 || sender > 0xffffff) throw new RangeError('CONNECT ID');
  if (channels.length < 1 || channels.length > 512) throw new RangeError('DMX length');
  const packets = [packet(3, [
    0x61, 0x70, 0x77, 0x91, sender, sender >> 8, sender >> 16, 0x58, 1, 5, sequence,
    channels.length, channels.length >> 8, 0
  ], 0x60)];
  for (let offset = 0; offset < channels.length; offset += 24) {
    const data = channels.subarray(offset, offset + 24);
    const last = offset + data.length === channels.length;
    const header = offset | (data.length << 9) | (last ? 0x8000 : 0);
    packets.push(packet(5, [0x44, 0x91, 1, sequence, header, header >> 8, 0, ...data], 0x5f));
  }
  return packets;
}

// Wait for the final packet of every frame. Null frames use responses throughout.
export function apeNeedsResponse(channels: Uint8Array, index: number, count: number) {
  return index === count - 1 || !channels.some(Boolean);
}

export interface ApeRate {
  current: number;
  peak: number;
  sustained: number | null;
}

export class ApeRateMeter {
  private frames = 0;
  private total = 0;
  private peak = 0;
  private windowStart: number;
  private sustained: number | null = null;

  constructor(private readonly start: number) { this.windowStart = start; }

  // Count sent frames after the final response. Freeze the first ten-second average.
  complete(now: number): ApeRate | null {
    this.frames++;
    this.total++;
    const elapsed = now - this.windowStart;
    if (elapsed < 1000) return null;
    const current = this.frames * 1000 / elapsed;
    this.peak = Math.max(this.peak, current);
    if (now - this.start >= 10000) this.sustained ??= this.total * 1000 / (now - this.start);
    this.frames = 0;
    this.windowStart = now;
    return { current, peak: this.peak, sustained: this.sustained };
  }
}
