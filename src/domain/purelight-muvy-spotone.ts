import { z } from 'zod';

const axis = z.number().int().min(0).max(65535);
export const spotOneAimSchema = z.object({ pan: axis, tilt: axis }).readonly();
export type SpotOneAim = z.infer<typeof spotOneAimSchema>;

export function sameSpotOneAim(first?: SpotOneAim, second?: SpotOneAim) {
  return first?.pan === second?.pan && first?.tilt === second?.tilt;
}

export function encodeSpotOne11(aim: SpotOneAim, level: number): Uint8Array {
  // Fixed white and fixed gobo. Keep strobe, speed, program and reset at zero.
  return Uint8Array.of(aim.pan >> 8, aim.pan & 255, aim.tilt >> 8, aim.tilt & 255,
    5, 0, 0, Math.round(255 * Math.max(0, Math.min(1, level))), 0, 0, 0);
}

// PURElight MUVY SpotOne, LIG0016704-000, manual 05/2022, pp. 28–29.
// Channel numbers are one-based as printed in the manual.
export const PURELIGHT_MUVY_SPOTONE_12 = Object.freeze({
  id: 'purelight-muvy-spotone-12ch',
  channelCount: 12,
  source: 'https://www.manualslib.de/manual/1438278/Purelight-Muvy-Spotone.html?page=28',
  channels: [
    { number: 1, function: 'pan', degrees: 540 },
    { number: 2, function: 'pan-fine', coarseChannel: 1 },
    { number: 3, function: 'tilt', degrees: 230 },
    { number: 4, function: 'tilt-fine', coarseChannel: 3 },
    { number: 5, function: 'color-wheel', ranges: [
      [0, 8, 'white'], [9, 19, 'red'], [20, 29, 'yellow'], [30, 39, 'blue'],
      [40, 49, 'green'], [50, 59, 'orange'], [60, 69, 'pink'], [70, 79, 'cyan'],
      [80, 89, 'cyan-pink'], [90, 99, 'pink-orange'], [100, 109, 'orange-green'],
      [110, 119, 'green-blue'], [120, 129, 'blue-yellow'], [130, 139, 'yellow-red'],
      [140, 255, 'rotation-slow-to-fast']
    ] },
    { number: 6, function: 'gobo-wheel', ranges: [
      [0, 8, 'open'], [9, 15, 'gobo-1'], [16, 23, 'gobo-2'], [24, 31, 'gobo-3'],
      [32, 39, 'gobo-4'], [40, 47, 'gobo-5'], [48, 55, 'gobo-6'], [56, 63, 'gobo-7'],
      [64, 71, 'shake-0'], [72, 79, 'shake-1'], [80, 87, 'shake-2'], [88, 95, 'shake-3'],
      [96, 103, 'shake-4'], [104, 111, 'shake-5'], [112, 119, 'shake-6'], [120, 127, 'shake-7'],
      [128, 255, 'rotation-slow-to-fast']
    ] },
    { number: 7, function: 'shutter', ranges: [[0, 9, 'open'], [10, 249, 'strobe-slow-to-fast'], [250, 255, 'open']] },
    { number: 8, function: 'dimmer' },
    { number: 9, function: 'pan-tilt-speed', direction: 'fast-to-slow' },
    { number: 10, function: 'macro' },
    { number: 11, function: 'auto-reset', ranges: [
      [0, 20, 'idle'], [21, 100, 'pan-auto'], [101, 200, 'tilt-auto'],
      [201, 249, 'pan-tilt-auto'], [250, 255, 'reset-hold-5-seconds']
    ] },
    { number: 12, function: 'unused' }
  ]
} as const);
// The 11CH hardware report corrects the order of the first four channels
// and gives finer color ranges than the manual. Verify both on the actual fixtures.
export const PURELIGHT_MUVY_SPOTONE_11 = Object.freeze({
  id: 'purelight-muvy-spotone-11ch',
  channelCount: 11,
  source: 'https://www.manualslib.de/manual/630435/Purelight-Muvy-Spotone.html?page=9',
  hardwareReport: 'https://forums.pioneerdj.com/hc/en-us/community/posts/360068306551-PURElight-MUVY-SpotOne',
  channels: [
    { number: 1, function: 'pan', degrees: 540 },
    { number: 2, function: 'pan-fine', coarseChannel: 1 },
    { number: 3, function: 'tilt', degrees: 230 },
    { number: 4, function: 'tilt-fine', coarseChannel: 3 },
    { number: 5, function: 'color-wheel', ranges: [
      [1, 9, 'white'], [10, 19, 'red'], [20, 29, 'yellow'], [30, 39, 'blue'],
      [40, 49, 'green'], [50, 59, 'amber'], [60, 69, 'purple'], [70, 79, 'cyan'],
      [80, 89, 'cyan-purple'], [90, 99, 'orange-purple'], [100, 109, 'green-orange'],
      [110, 119, 'blue-green'], [120, 129, 'yellow-blue'], [130, 139, 'red-yellow'],
      [140, 255, 'rotation-slow-to-fast']
    ] },
    { number: 6, function: 'gobo-wheel', ranges: [
      [0, 63, 'fixed-gobo'], [64, 127, 'gobo-shutter'], [128, 255, 'rotation-slow-to-fast']
    ] },
    { number: 7, function: 'strobe', direction: 'slow-to-fast' },
    { number: 8, function: 'dimmer' },
    { number: 9, function: 'pan-tilt-speed' },
    { number: 10, function: 'auto-sound-program' },
    { number: 11, function: 'reset', ranges: [[250, 255, 'reset-hold-5-seconds']] }
  ]
} as const);
