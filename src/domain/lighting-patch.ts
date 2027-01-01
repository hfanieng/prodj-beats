import { APE_LABS_RGBW_16, encodeApeLabsRgbw16, decodeApeLabsRgbw16 } from './fixture-profile';
import type { LightOutput } from './light-output';
import type { SentFixture } from './lighting-output-status';
import { darkSpotOneLook, parkedSpotOne, encodeSpotOne11, spotOneLook, type SpotOneAim, type SpotOneLook, type SpotOneScene } from './purelight-muvy-spotone';
import { sweepLook, trussSweepGain, type Sweep } from './spot-one-sweep';
import { DEFAULT_RIG, RIG_POSITIONS } from './rig';

const channelsPerSpot = APE_LABS_RGBW_16.channelCount;
export type LightingPatch = readonly Readonly<Pick<SentFixture, 'id' | 'startAddress'> & {
  sourceId?: typeof RIG_POSITIONS[number];
  automaticSlot?: number;
  positionName?: string;
  universe?: number;
  spotOneAim?: SpotOneAim;
}>[];
export const MONITOR_PATCH: LightingPatch = Object.freeze(
  DEFAULT_RIG.fixtures.map(({ positionId, startAddress }) => Object.freeze({ id: positionId, startAddress }))
);

export function patchForUniverse(patch: LightingPatch, universe: number | undefined, includeUnassigned: boolean): LightingPatch {
  if (includeUnassigned && patch.every(fixture => fixture.universe === undefined || fixture.universe === universe)) return patch;
  return patch.filter(fixture => fixture.universe === undefined ? includeUnassigned : fixture.universe === universe);
}

export type LightingScene = SpotOneScene & { banks?: readonly LightOutput[] };

/** Universe 0: twelve fixtures at 1, 9, …, 89. Unpatched channels stay dark. */
export function encodeMonitorUniverse(frame: LightingScene, masterDimmer = 1,
  patch: LightingPatch = MONITOR_PATCH, smoothed?: ReadonlyMap<string, SpotOneLook>, sweep?: Sweep): Uint8Array {
  const data = new Uint8Array(512);
  for (const { id, startAddress, sourceId = id, automaticSlot, spotOneAim } of patch) {
    const light = automaticSlot !== undefined && frame.banks && !spotOneAim
      ? frame.banks[automaticSlot] : frame.spots.find(spot => spot.id === sourceId);
    if (spotOneAim) {
      if (sweep !== undefined) {
        const look = sweepLook(spotOneAim, sweep, masterDimmer, frame.status === 'synced');
        data.set(encodeSpotOne11({ pan: look.pan, tilt: look.tilt }, look), startAddress - 1);
        continue;
      }
      if (parkedSpotOne(spotOneAim)) {
        data.set(encodeSpotOne11(spotOneAim, darkSpotOneLook), startAddress - 1);
        continue;
      }
      const sampled = smoothed?.get(sourceId) ?? darkSpotOneLook;
      const dimmer = Math.round(masterDimmer * sampled.dimmer);
      const adjusted = dimmer ? { ...sampled, dimmer } : darkSpotOneLook;
      data.set(encodeSpotOne11(spotOneAim, smoothed ? adjusted : spotOneLook(light, masterDimmer, frame.phrase)), startAddress - 1);
    } else if (light) {
      data.set(encodeApeLabsRgbw16(light, masterDimmer * (sweep ? trussSweepGain : 1)), startAddress - 1);
    }
  }
  return data;
}

export function darkUniverse(patch: LightingPatch): Uint8Array {
  return encodeMonitorUniverse({ spots: [] }, 0, patch);
}

export function decodeMonitorUniverse(data: Uint8Array, patch: LightingPatch = MONITOR_PATCH): SentFixture[] {
  if (data.length !== 512) throw new RangeError('Lighting patch requires a full 512-channel universe');
  return patch.map(({ id, startAddress, spotOneAim }) => {
    const offset = startAddress - 1;
    if (spotOneAim) {
      const spotOne = { color: data[offset + 4]!, gobo: data[offset + 5]!, dimmer: data[offset + 7]!,
        pan: data[offset]! * 256 + data[offset + 1]!,
        tilt: data[offset + 2]! * 256 + data[offset + 3]! };
      return { id, startAddress, spotOne, values: [0, 0, 0, spotOne.dimmer * 257] };
    }
    return { id, startAddress, values: decodeApeLabsRgbw16(data.subarray(offset, offset + channelsPerSpot)) };
  });
}
