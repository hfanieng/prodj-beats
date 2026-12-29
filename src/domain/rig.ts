import { APE_LABS_RGBW_16 } from './fixture-profile';
import { BACKTRUSS_SPOT_IDS, FRONTTRUSS_SPOT_IDS } from './light-output';

export const RIG_POSITIONS = [...FRONTTRUSS_SPOT_IDS.left, ...FRONTTRUSS_SPOT_IDS.right, ...BACKTRUSS_SPOT_IDS] as const;

export function isStandardRigPosition(id: string): id is typeof RIG_POSITIONS[number] {
  return RIG_POSITIONS.some(position => position === id);
}

const DEFAULT_TRUSSES = Object.freeze([
  Object.freeze({ id: 'front', name: 'Fronttruss' }),
  Object.freeze({ id: 'back', name: 'Backtruss' })
] as const);

export function defaultTrussId(positionId: typeof RIG_POSITIONS[number]) {
  return positionId.startsWith('B') ? 'back' : 'front';
}

export function riggingGroups<T extends { positionId: string }>(trussId: string, fixtures: readonly T[]) {
  if (trussId !== DEFAULT_TRUSSES[0].id) return { direct: fixtures, areas: [] };

  const areas = ([['Links', FRONTTRUSS_SPOT_IDS.left], ['Rechts', FRONTTRUSS_SPOT_IDS.right]] as const)
    .map(([label, positions]) => ({ label, fixtures: positions.flatMap(position =>
      fixtures.filter(fixture => fixture.positionId === position)) }));
  return { areas, direct: fixtures.filter(fixture => !areas.some(area => area.fixtures.includes(fixture))) };
}

interface RigFixture {
  readonly positionId: typeof RIG_POSITIONS[number];
  readonly trussId: typeof DEFAULT_TRUSSES[number]['id'];
  readonly profile: typeof APE_LABS_RGBW_16;
  readonly startAddress: number;
}

interface Rig {
  readonly trusses: typeof DEFAULT_TRUSSES;
  readonly fixtures: readonly RigFixture[];
}

export const DEFAULT_RIG: Rig = Object.freeze({
  trusses: DEFAULT_TRUSSES,
  fixtures: Object.freeze(RIG_POSITIONS.map((positionId, index) => Object.freeze({
    positionId,
    trussId: defaultTrussId(positionId),
    profile: APE_LABS_RGBW_16,
    startAddress: 1 + index * APE_LABS_RGBW_16.channelCount
  })))
});
