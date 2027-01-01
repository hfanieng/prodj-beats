import { z } from 'zod';
import type { LightOutput } from './light-output';

const axis = z.number().int().min(0).max(65535);
export const spotOneAimSchema = z.object({ pan: axis, tilt: axis, lowerTilt: axis.optional(), panTarget: axis.optional(), panTilt: axis.optional() })
  .refine(({ tilt, lowerTilt }) => lowerTilt !== tilt, {
    path: ['lowerTilt'], message: 'Das untere Tilt-Ziel muss sich vom Startwert unterscheiden.'
  }).refine(({ pan, panTarget }) => panTarget !== pan, {
    path: ['panTarget'], message: 'Das Pan-Ziel muss sich vom Startwert unterscheiden.'
  }).refine(({ panTarget, panTilt }) => panTilt === undefined || panTarget !== undefined, {
    path: ['panTilt'], message: 'Ein Tilt-Wert für die seitliche Fahrt erfordert ein Pan-Ziel.'
  }).readonly();
export type SpotOneAim = z.infer<typeof spotOneAimSchema>;

export function sameSpotOneAim(first?: SpotOneAim, second?: SpotOneAim) {
  return first?.pan === second?.pan && first?.tilt === second?.tilt && first?.lowerTilt === second?.lowerTilt && first?.panTarget === second?.panTarget
    && first?.panTilt === second?.panTilt;
}

// Use only the static filter positions within the verified 11-channel ranges.
const staticColors = [
  { channel: 5, name: 'Weiß', rgb: [1, 1, 1] },
  { channel: 15, name: 'Rot', rgb: [1, 0, 0] },
  { channel: 25, name: 'Gelb', rgb: [1, 1, 0] },
  { channel: 35, name: 'Blau', rgb: [0, 0, 1] },
  { channel: 45, name: 'Grün', rgb: [0, 1, 0] },
  { channel: 55, name: 'Amber', rgb: [1, 0.4, 0] },
  { channel: 65, name: 'Violett', rgb: [0.7, 0, 1] },
  { channel: 75, name: 'Cyan', rgb: [0, 1, 1] }
] as const;

export const spotOneLookSchema = z.object({
  color: z.number().int().min(0).max(255),
  gobo: z.number().int().min(0).max(255),
  dimmer: z.number().int().min(0).max(255),
  pan: axis.optional(),
  tilt: axis.optional()
});
export type SpotOneLook = z.infer<typeof spotOneLookSchema>;
export const darkSpotOneLook: SpotOneLook = { color: 5, gobo: 0, dimmer: 0 };

// A configured Tilt sweep parks at its start, not at a fixed lighting position.
export function parkedSpotOne(aim: SpotOneAim) {
  return aim.lowerTilt !== undefined;
}

export function spotOneLook(light?: LightOutput, masterDimmer = 1, phrase?: string | null): SpotOneLook {
  if (!light) return darkSpotOneLook;

  const [red, green, blue, white] = light.color;
  const peak = Math.max(red, green, blue);
  const dimmer = Math.round(255 * Math.max(0, Math.min(1, Math.max(peak, white) * light.intensity * masterDimmer)));
  if (!dimmer) return darkSpotOneLook;

  const rgb = [red, green, blue].map(level => (level + white) / (peak + white));
  const distance = (filter: typeof staticColors[number]) =>
    filter.rgb.reduce<number>((total, level, index) => total + (level - rgb[index]!) ** 2, 0);
  const filter = staticColors.reduce((nearest, candidate) => distance(candidate) < distance(nearest) ? candidate : nearest);
  // Fixed pattern in the chorus and drop. No rotation or shake ranges.
  const gobo = phrase?.startsWith('chorus') || phrase === 'drop' ? 24 : 0;
  return { color: filter.channel, gobo, dimmer };
}

// Use the two palette colours even when their RGBW chases are currently dimmed.
export function tiltFilters(scene: SpotOneScene): readonly [number, number] {
  const channels = ['B1', 'B2'].map(id => {
    const source = scene.spots.find(spot => spot.id === id);
    return source && spotOneLook({ color: source.color, intensity: 1 }).color;
  });
  const primary = channels[0] && channels[0] !== 5 ? channels[0] : 35;
  const accent = channels[1];
  return [primary, accent && accent !== 5 && accent !== primary ? accent : primary === 75 ? 35 : 75];
}

export type SpotOneScene = {
  headIntensity?: number;
  spots: readonly (LightOutput & { id: string })[];
  phrase?: string | null;
  status?: 'waiting' | 'synced' | 'paused';
  beatWithinBar?: number | null;
};

/** Rate-limit the automatic dimmer per light signal before applying the master fader. */
export class SpotOneDimming {
  private at: number | undefined;
  private levels = new Map<string, { level: number; look: SpotOneLook }>();

  reset() {
    this.at = undefined;
    this.levels.clear();
  }

  sample(scene: SpotOneScene, now: number): ReadonlyMap<string, SpotOneLook> {
    if (scene.status === 'waiting') {
      this.reset();
      return new Map();
    }
    if (this.at !== undefined && now < this.at) this.reset();
    const elapsed = this.at === undefined ? 0 : now - this.at;
    this.at = now;
    const current = new Map<string, { level: number; look: SpotOneLook }>();
    for (const light of scene.spots) {
      const target = spotOneLook(scene.headIntensity === undefined ? light
        : { color: light.color, intensity: scene.headIntensity }, 1, scene.phrase);
      const previous = this.levels.get(light.id);
      const from = previous?.level ?? 0;
      const difference = target.dimmer - from;
      // Full-range rise and fall take 520 ms and 900 ms respectively.
      const limit = 255 * elapsed / (difference > 0 ? 520 : 900);
      const level = Math.abs(difference) <= limit ? target.dimmer : from + Math.sign(difference) * limit;
      const dimmer = Math.round(level);
      // During a short dark cue keep the previous filter and gobo as the beam fades.
      const look = dimmer ? { ...(target.dimmer ? target : previous?.look ?? target), dimmer } : darkSpotOneLook;
      current.set(light.id, { level, look });
    }
    this.levels = current;
    return new Map([...current].map(([id, { look }]) => [id, look]));
  }
}

export function previewSpotOneLook(look: SpotOneLook) {
  const filter = staticColors.find(item => item.channel === look.color);
  const intensity = look.dimmer / 255;
  return { intensity, colorName: filter?.name ?? 'Unbekannt',
    color: filter ? `rgb(${filter.rgb.map(value => Math.round(value * 255)).join(',')})` : 'transparent' };
}

export function encodeSpotOne11(aim: SpotOneAim, look: SpotOneLook): Uint8Array {
  // Strobe, speed, program and reset remain at zero.
  return Uint8Array.of(aim.pan >> 8, aim.pan & 255, aim.tilt >> 8, aim.tilt & 255,
    look.color, look.gobo, 0, look.dimmer, 0, 0, 0);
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
