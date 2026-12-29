// Linear control values in [0, 1]; keep floating-point precision until encoding.
export type RGBW = readonly [red: number, green: number, blue: number, warmWhite: number];

export const FRONTTRUSS_SPOT_IDS = {
  left: ['L1', 'L2', 'L3', 'L4'],
  right: ['R1', 'R2', 'R3', 'R4']
} as const;
export const BACKTRUSS_SPOT_IDS = ['B1', 'B2', 'B3', 'B4'] as const;

export interface LightOutput {
  color: RGBW;
  /** Logical fixture dimmer, independent of the fixture's physical channels. */
  intensity: number;
}

export function assertUnitValue(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError('Light values must be finite numbers between 0 and 1');
  }
}
