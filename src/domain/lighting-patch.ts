import { APE_LABS_RGBW_16, encodeApeLabsRgbw16, decodeApeLabsRgbw16 } from './fixture-profile';
import type { SentFixture } from './lighting-output-status';
import type { LightOutput } from './light-output';
import { DEFAULT_RIG, RIG_POSITIONS } from './rig';

const channelsPerSpot = APE_LABS_RGBW_16.channelCount;
export type LightingPatch = readonly Readonly<Pick<SentFixture, 'id' | 'startAddress'> & {
  sourceId?: typeof RIG_POSITIONS[number];
  positionName?: string;
  universe?: number;
}>[];
export const MONITOR_PATCH: LightingPatch = Object.freeze(
  DEFAULT_RIG.fixtures.map(({ positionId, startAddress }) => Object.freeze({ id: positionId, startAddress }))
);

export function patchForUniverse(patch: LightingPatch, universe: number | undefined, includeUnassigned: boolean): LightingPatch {
  if (includeUnassigned && patch.every(fixture => fixture.universe === undefined || fixture.universe === universe)) return patch;
  return patch.filter(fixture => fixture.universe === undefined ? includeUnassigned : fixture.universe === universe);
}

/** Universe 0: twelve fixtures at 1, 9, …, 89. Unpatched channels stay dark. */
export function encodeMonitorUniverse(frame: { spots: readonly (LightOutput & { id: string })[] }, masterDimmer = 1,
  patch: LightingPatch = MONITOR_PATCH): Uint8Array {
  const data = new Uint8Array(512);
  for (const { id, startAddress, sourceId = id } of patch) {
    const light = frame.spots.find(spot => spot.id === sourceId);
    if (light) data.set(encodeApeLabsRgbw16(light, masterDimmer), startAddress - 1);
  }
  return data;
}

export function decodeMonitorUniverse(data: Uint8Array, patch: LightingPatch = MONITOR_PATCH): SentFixture[] {
  if (data.length !== 512) throw new RangeError('Lighting patch requires a full 512-channel universe');
  return patch.map(({ id, startAddress }) => ({ id, startAddress,
    values: decodeApeLabsRgbw16(data.subarray(startAddress - 1, startAddress - 1 + channelsPerSpot)) }));
}
