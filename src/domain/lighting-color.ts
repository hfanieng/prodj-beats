import { normalizeMusicalKey } from './djay-key';
import type { RGBW } from './light-output';

const rgb = (r: number, g: number, b: number): RGBW => [r / 255, g / 255, b / 255, 0];

interface BankStyle { palette?: readonly [RGBW, RGBW, RGBW]; saturation: number; stepMultiplier: number; minFade: number; pulse: number }
// ProDJ Beats interpretations of the bank labels, not rekordbox macro emulation.
const BANK_STYLES: Readonly<Record<string, Readonly<BankStyle>>> = {
  default: { saturation: 1, stepMultiplier: 1, minFade: 0, pulse: 1 },
  cool: { palette: [rgb(70, 135, 245), rgb(55, 210, 225), rgb(150, 95, 240)], saturation: 0.95, stepMultiplier: 1, minFade: 0.75, pulse: 0.8 },
  natural: { palette: [rgb(65, 180, 140), rgb(125, 205, 155), rgb(180, 205, 100)], saturation: 0.9, stepMultiplier: 1, minFade: 0.75, pulse: 0.8 },
  hot: { palette: [rgb(245, 60, 70), rgb(250, 130, 55), rgb(230, 55, 130)], saturation: 1.1, stepMultiplier: 1, minFade: 0.6, pulse: 0.9 },
  subtle: { palette: [rgb(110, 155, 200), rgb(140, 190, 195), rgb(170, 140, 195)], saturation: 0.7, stepMultiplier: 2, minFade: 0.9, pulse: 0.5 },
  warm: { palette: [rgb(245, 170, 65), rgb(245, 120, 60), rgb(250, 205, 95)], saturation: 0.95, stepMultiplier: 1, minFade: 0.8, pulse: 0.7 },
  vivid: { palette: [rgb(45, 190, 245), rgb(150, 65, 245), rgb(245, 55, 170)], saturation: 1.15, stepMultiplier: 1, minFade: 0.6, pulse: 0.9 },
  'club-1': { palette: [rgb(65, 105, 235), rgb(120, 65, 235), rgb(195, 60, 220)], saturation: 1.1, stepMultiplier: 1, minFade: 0.65, pulse: 0.85 },
  'club-2': { palette: [rgb(180, 65, 230), rgb(55, 205, 205), rgb(235, 65, 155)], saturation: 1.05, stepMultiplier: 2, minFade: 0.75, pulse: 0.75 }
};

export function lightingBankStyle(bank: string | null | undefined): Readonly<BankStyle> {
  const name = bank?.trim().toLowerCase().replaceAll('_', '-') ?? 'default';
  return Object.hasOwn(BANK_STYLES, name) ? BANK_STYLES[name]! : BANK_STYLES.default!;
}

// Adjacent Camelot numbers are one twelfth of a colour wheel apart.
// Relative minor and major share the hue. Minor is more saturated.
function harmonicPair(camelot: string | null, peak: boolean): readonly [RGBW, RGBW] | null {
  const key = camelot && normalizeMusicalKey(camelot);
  if (!key) return null;
  const hue = (key.number - 1) * 30;
  const saturation = key.letter === 'A' ? 0.88 : 0.72;
  return [hsv(hue, saturation, 1), hsv((hue + (peak ? 60 : 30)) % 360, saturation, 1)];
}

/** Phrase colors; energy can shift each hue by at most eight degrees. */
export function phrasePalette(phrase: string | null, energy = 0.5, bank: string | null = null, mood: string | null = null,
  camelot: string | null = null, step = 0): readonly [RGBW, RGBW] {
  const style = lightingBankStyle(bank);
  // Alternate four bars of harmonic colour with a saturated pair on the same wheel as the heads.
  if (!style.palette && !phrase?.startsWith('break')) {
    const block = Math.floor(step / 16) % 4;
    if (block === 1) return [rgb(255, 0, 0), rgb(255, 255, 0)];
    if (block === 3) return [rgb(0, 255, 0), rgb(0, 0, 255)];
  }
  const chorus = phrase?.startsWith('chorus');
  const calm = phrase?.startsWith('intro') || phrase?.startsWith('outro');
  const breakPhrase = phrase?.startsWith('break');
  // The bank owns the color family; phrases select related accents inside it.
  const harmonic = style.palette ? null : harmonicPair(camelot, !!chorus || phrase === 'drop');
  const pair: readonly [RGBW, RGBW] = style.palette
    ? [style.palette[0], style.palette[chorus || breakPhrase ? 2 : 1]]
    : harmonic ? harmonic
    : phrase?.startsWith('intro') || phrase?.startsWith('outro')
    ? [rgb(0, 30, 255), rgb(0, 230, 30)]
    : phrase?.startsWith('chorus') ? [rgb(255, 220, 20), rgb(255, 0, 0)]
    : phrase?.startsWith('break') ? [rgb(255, 0, 0), rgb(0, 30, 255)]
    : [rgb(0, 230, 30), rgb(0, 30, 255)];
  const category = mood?.toLowerCase();
  const moodSaturation = category === 'low' ? 0.85 : category === 'high' ? 1.08 : 1;
  const phraseSaturation = moodSaturation * (style.palette || harmonic ? (chorus ? 1 : breakPhrase ? 0.7 : calm ? 0.85 : 0.9) : 1);
  const level = Number.isFinite(energy) ? Math.max(0, Math.min(1, energy)) : 0.5;
  if (level === 0.5 && style.saturation === 1 && phraseSaturation === 1) return pair;
  return pair.map(color => adaptColor(color, level, style, phraseSaturation)) as unknown as readonly [RGBW, RGBW];
}

function adaptColor([r, g, b]: RGBW, energy: number, style: Readonly<BankStyle>, phraseSaturation: number): RGBW {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let hue = delta === 0 ? 0 : max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  hue = ((hue * 60 + (energy - 0.5) * 16) % 360 + 360) % 360;
  const saturation = Math.min(1, (max === 0 ? 0 : delta / max) * style.saturation * phraseSaturation * (1 + (energy - 0.5) * 0.4));
  return hsv(hue, saturation, max);
}

function hsv(hue: number, saturation: number, max: number): RGBW {
  const chroma = max * saturation, x = chroma * (1 - Math.abs((hue / 60) % 2 - 1)), offset = max - chroma;
  const sector = Math.floor(hue / 60);
  const values = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][sector]!;
  return [values[0]! + offset, values[1]! + offset, values[2]! + offset, 0];
}

function mixColor(a: RGBW, b: RGBW, amount: number): RGBW {
  const mix = (i: number) => a[i]! * (1 - amount) + b[i]! * amount;
  return [mix(0), mix(1), mix(2), mix(3)];
}

export const WARM_WHITE: RGBW = [0, 0, 0, 1];
const BLACK: RGBW = [0, 0, 0, 0];

export function switchesWhite(from: RGBW, to: RGBW): boolean {
  const hasRgb = (color: RGBW) => color[0] > 0 || color[1] > 0 || color[2] > 0;
  return (from[3] > 0 && hasRgb(to)) || (to[3] > 0 && hasRgb(from));
}

// Fade through black when changing emitters. RGB and warm white never overlap on one spot.
export function fadeSpotColor(from: RGBW, to: RGBW, amount: number): RGBW {
  if (!switchesWhite(from, to)) return mixColor(from, to, amount);
  return amount < 0.5 ? mixColor(from, BLACK, amount * 2) : mixColor(BLACK, to, amount * 2 - 1);
}

/** Physical order L1 … L4, R1 … R4. Movement controls the dimmers independently. */
export function phraseColors(phrase: string | null, palette: readonly [RGBW, RGBW], energy = 0.5): RGBW[] {
  const [base, accent] = palette;
  const calm = phrase?.startsWith('intro') || phrase?.startsWith('outro');
  const bridge = phrase?.startsWith('bridge');
  return Array.from({ length: 8 }, (_, index): RGBW => {
    const inward = Math.min(index, 7 - index);
    if (calm) return inward === 1 ? [0, 0, 0, 0.35] : base;
    if (phrase?.startsWith('break')) return WARM_WHITE;
    if (phrase?.startsWith('chorus') || phrase === 'drop') return inward % 2 ? accent : base;
    if ((bridge || phrase?.startsWith('verse')) && inward === 2) return [0, 0, 0, 0.2 + 0.3 * energy];
    if (bridge) return mixColor(base, accent, index / 7);
    return mixColor(base, accent, inward / 3);
  });
}
