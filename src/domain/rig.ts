import { APE_LABS_RGBW_16 } from './fixture-profile';
import { BACKTRUSS_SPOT_IDS, FRONTTRUSS_SPOT_IDS } from './light-output';

const positions = [...FRONTTRUSS_SPOT_IDS.left, ...FRONTTRUSS_SPOT_IDS.right, ...BACKTRUSS_SPOT_IDS];

interface RigFixture {
  readonly positionId: typeof positions[number];
  readonly profile: typeof APE_LABS_RGBW_16;
  readonly startAddress: number;
}

interface Rig {
  readonly fixtures: readonly RigFixture[];
}

export const DEFAULT_RIG: Rig = Object.freeze({
  fixtures: Object.freeze(positions.map((positionId, index) => Object.freeze({
    positionId,
    profile: APE_LABS_RGBW_16,
    startAddress: 1 + index * APE_LABS_RGBW_16.channelCount
  })))
});
