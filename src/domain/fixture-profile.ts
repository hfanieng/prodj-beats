import { assertUnitValue, type LightOutput } from './light-output';

// Fixture-relative, zero-based coarse/fine offsets. No transport or device configuration.
export const APE_LABS_RGBW_16 = Object.freeze({
  id: 'ape-labs-rgbw-16bit',
  channelCount: 8,
  // Display approximation only, not measured LED primaries or a DMX correction.
  warmWhitePreview: Object.freeze([1, 0.85, 0.65]),
  source: 'https://apelabs.com/en/manual/apecoin/dmx.html',
  channels: Object.freeze([
    Object.freeze([0, 1]), // Red
    Object.freeze([2, 3]), // Green
    Object.freeze([4, 5]), // Blue
    Object.freeze([6, 7])  // Warm white
  ])
});

export const apeLabsLastStartAddress = 512 - APE_LABS_RGBW_16.channelCount + 1;
export const dmxStartAddressError = (channelCount: number) => `Gib eine ganze Zahl von 1 bis ${512 - channelCount + 1} ein.`;
export const apeLabsStartAddressError = dmxStartAddressError(APE_LABS_RGBW_16.channelCount);

export function parseDmxStartAddress(value: string, channelCount: number): number | null {
  const text = value.trim();
  const address = Number(text);
  return /^\d+$/.test(text) && address >= 1 && address <= 512 - channelCount + 1 ? address : null;
}

export function parseApeLabsStartAddress(value: string): number | null {
  return parseDmxStartAddress(value, APE_LABS_RGBW_16.channelCount);
}

export type Rgbw16 = readonly [red: number, green: number, blue: number, warmWhite: number];

/** Encode one fixture; dimming applies once, before the only output quantization. */
export function encodeApeLabsRgbw16(light: LightOutput, masterDimmer = 1): Uint8Array {
  assertUnitValue(light.intensity);
  assertUnitValue(masterDimmer);
  if (light.color.length !== 4) throw new RangeError('RGBW requires four color components');
  const data = new Uint8Array(APE_LABS_RGBW_16.channelCount);
  light.color.forEach((channel, index) => {
    assertUnitValue(channel);
    const value = Math.round(channel * light.intensity * masterDimmer * 65535);
    const [coarse, fine] = APE_LABS_RGBW_16.channels[index]!;
    data[coarse!] = value >>> 8;
    data[fine!] = value & 0xff;
  });
  return data;
}

/** Read the actual coarse/fine pairs back into logical R,G,B,W order. */
export function decodeApeLabsRgbw16(data: Uint8Array): Rgbw16 {
  if (data.length !== APE_LABS_RGBW_16.channelCount) throw new RangeError('RGBW 16-bit requires eight DMX bytes');
  return APE_LABS_RGBW_16.channels.map(([coarse, fine]) => data[coarse!]! * 256 + data[fine!]!) as unknown as Rgbw16;
}

/** Use the same dimmed channel levels in the software preview and the DMX output. */
export function apeLabsPreviewValues(light: LightOutput): Rgbw16 {
  return decodeApeLabsRgbw16(encodeApeLabsRgbw16(light));
}

/** Render an already-sent frame without applying intensity or quantization again. */
export function apeLabsSentPreviewRgb(values: Rgbw16): readonly number[] {
  return values.slice(0, 3).map((channel, index) => {
    const linear = Math.min(1, (channel + values[3] * APE_LABS_RGBW_16.warmWhitePreview[index]!) / 65535);
    const srgb = linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
    return Math.round(srgb * 255);
  });
}

/** Arc lengths follow the linear DMX levels. Only the mixed colour uses sRGB. */
export function apeLabsSpotPreview(values: Rgbw16) {
  return {
    center: apeLabsSentPreviewRgb(values),
    levels: values.map(value => value / 65535)
  };
}
