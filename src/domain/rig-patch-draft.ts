import { z } from 'zod';
import { artNetUniverseSchema } from './art-net-discovery';
import { APE_LABS_RGBW_16, dmxStartAddressError, parseDmxStartAddress } from './fixture-profile';
import { fixtureCatalogProfile, fixtureCatalogSchema, fixtureIdSchema, fixtureProfileIdSchema, fixtureDmxBlockReason,
  type CatalogFixture } from './fixture-catalog';
import { spotOneAimSchema } from './purelight-muvy-spotone';
import { DEFAULT_RIG, RIG_POSITIONS, defaultTrussId, isStandardRigPosition } from './rig';

export interface RigPatchFields {
  name?: string;
  fixtureId?: string;
  positionId: string;
  startAddress: string;
  universe?: number;
  profileId?: CatalogFixture['profileId'];
  frontAim?: CatalogFixture['frontAim'];
}

export const rigFixtureNameLimit = 80;
export const maxRigFixtures = 512 / APE_LABS_RGBW_16.channelCount;

export interface RigPositionFields { id: string; sourceId: typeof RIG_POSITIONS[number] }
export interface RigTrussFields { id: string; name: string; positions?: RigPositionFields[] }
export interface AssignedRigPatchFields extends RigPatchFields { trussId: string }

type RigPositionRef = Pick<AssignedRigPatchFields, 'trussId' | 'positionId'>;

export function rigFixtureAddressing(fixture: Pick<CatalogFixture, 'profileId' | 'universe' | 'frontAim'>) {
  const { profileId, universe, frontAim } = fixture;
  return {
    ...(profileId === APE_LABS_RGBW_16.id ? {} : { profileId }),
    ...(universe === undefined ? {} : { universe }),
    ...(frontAim ? { frontAim } : {})
  };
}

export function sameRigPosition(first: RigPositionRef, second: RigPositionRef): boolean {
  return first.trussId === second.trussId && first.positionId === second.positionId;
}

export const defaultRigPatchFields = (): RigPatchState['saved'] => ({
  trusses: DEFAULT_RIG.trusses.map(truss => ({ ...truss })),
  fixtures: DEFAULT_RIG.fixtures.map(({ positionId, trussId, startAddress }) => ({
    name: positionId, positionId, trussId, startAddress: String(startAddress)
  }))
});

const positionId = z.string().trim().min(1).max(rigFixtureNameLimit);
const customPosition = z.object({ id: positionId, sourceId: z.enum(RIG_POSITIONS) });
const fixtureFields = z.object({
  name: z.string().trim().min(1).max(rigFixtureNameLimit).optional(), fixtureId: fixtureIdSchema.optional(),
  positionId,
  universe: artNetUniverseSchema.optional(),
  profileId: fixtureProfileIdSchema.optional(),
  frontAim: spotOneAimSchema.optional(),
  startAddress: z.string().trim().transform(value => /^\d+$/.test(value) ? String(Number(value)) : value)
});
const trussId = z.string().min(1).max(80);
const patchSchema = z.object({
  trusses: z.array(z.object({ id: trussId, name: z.string().trim().min(1).max(rigFixtureNameLimit),
    positions: z.array(customPosition).optional() })),
  fixtures: z.array(fixtureFields.extend({ trussId })).max(maxRigFixtures)
}).refine(({ trusses, fixtures }) => {
  const errors = validateRigDraft(trusses, fixtures);
  const uniquePositions = trusses.every(truss => {
    const positions = rigPositionIds(truss).map(id => id.toLowerCase());
    return new Set(positions).size === positions.length;
  });
  return uniquePositions
    && new Set(trusses.map(truss => truss.id)).size === trusses.length
    && errors.trusses.every(error => !error) && errors.fixtures.every(error => !Object.keys(error).length);
});

// Old files stored the fixtures directly under saved/active, without physical groups.
const legacyPatch = z.array(fixtureFields.extend({ positionId: z.enum(RIG_POSITIONS) })).max(RIG_POSITIONS.length)
  .transform((fixtures): z.input<typeof patchSchema> => ({
  trusses: DEFAULT_RIG.trusses.map(truss => ({ ...truss })),
  fixtures: fixtures.map(fixture => ({ ...fixture, trussId: defaultTrussId(fixture.positionId) }))
})).pipe(patchSchema);

const storedPatch = z.union([patchSchema, legacyPatch]);
export const rigPatchCommandSchema = z.object({ action: z.enum(['save', 'apply']), patch: patchSchema, expectedSaved: patchSchema.optional() });
export const rigPatchStateSchema = z.object({ saved: storedPatch, active: storedPatch, catalog: fixtureCatalogSchema.optional() });
export type RigPatchState = z.infer<typeof rigPatchStateSchema>;

// Assign the two additional RGBW banks before splitting the patch by universe.
// Use rig order, independent of editable labels, addresses and moving-head towers.
export function automaticBanks(patch: RigPatchState['saved']) {
  const slots = new Map<string, number>();
  let bank = 0;
  for (const truss of patch.trusses) {
    if (DEFAULT_RIG.trusses.some(item => item.id === truss.id)) continue;
    const rows = patch.fixtures.filter(row => row.trussId === truss.id && row.fixtureId &&
      (!row.profileId || row.profileId === APE_LABS_RGBW_16.id) && !isStandardRigPosition(row.positionId));
    if (!rows.length) continue;
    rows.forEach((row, index) => slots.set(row.fixtureId!, bank * 4 + index % 4));
    if (++bank === 2) break;
  }
  return slots;
}

export function rigPatchForDmx(patch: RigPatchState['saved']): RigPatchState['active'] {
  return { ...patch, fixtures: patch.fixtures.filter(row => !fixtureDmxBlockReason(row)) };
}

export function rigPositionIds(truss?: RigTrussFields): string[] {
  return [...RIG_POSITIONS, ...(truss?.positions?.map(position => position.id) ?? [])];
}

export function configuredRigPositionIds(truss: RigTrussFields): string[] {
  const defaults = DEFAULT_RIG.fixtures.filter(fixture => fixture.trussId === truss.id).map(fixture => fixture.positionId);
  return [...defaults, ...(truss.positions?.map(position => position.id) ?? [])];
}

export function validateRigDraft(trusses: readonly RigTrussFields[], fixtures: readonly AssignedRigPatchFields[]) {
  const names = trusses.map(truss => truss.name.trim().toLowerCase());
  const fixtureErrors = validateRigPatch(fixtures, trusses);
  return {
    trusses: names.map((name, index) => {
      if (!name) return 'Gib der Traverse einen Namen.';
      if (trusses[index].name.trim().length > rigFixtureNameLimit) return `Maximal ${rigFixtureNameLimit} Zeichen.`;
      return names.indexOf(name) !== names.lastIndexOf(name) ? 'Dieser Traversenname ist mehrfach vergeben.' : undefined;
    }),
    fixtures: fixtureErrors.map((errors, index) => ({
      ...errors,
      ...(!trusses.some(truss => truss.id === fixtures[index].trussId) ? { trussId: 'Wähle eine Traverse.' } : {})
    }))
  };
}

export function validateRigPatch(rows: readonly (RigPatchFields & { trussId?: string })[], trusses: readonly RigTrussFields[] = []) {
  const widths = rows.map(({ profileId }) =>
    (profileId && fixtureCatalogProfile(profileId)?.channelCount) || APE_LABS_RGBW_16.channelCount);
  const addresses = rows.map(({ startAddress }, index) => parseDmxStartAddress(startAddress, widths[index]));

  return rows.map(({ name, positionId, fixtureId, trussId, universe }, index) => {
    const errors: Partial<Record<keyof RigPatchFields, string>> = {};
    if (fixtureId) {
      if (rows.some((row, other) => other !== index && row.fixtureId === fixtureId)) errors.fixtureId = 'Dieses Fixture ist bereits platziert.';
    } else if (!name?.trim()) errors.name = 'Gib der Leuchte einen Namen.';
    else if (name.trim().length > rigFixtureNameLimit) errors.name = `Maximal ${rigFixtureNameLimit} Zeichen.`;
    const standardPosition = isStandardRigPosition(positionId);
    const customPosition = fixtureId && trusses.find(truss => truss.id === trussId)?.positions?.some(position => position.id === positionId);
    if (!standardPosition && !customPosition) {
      errors.positionId = 'Wähle eine Lichtposition.';
    } else if (standardPosition && rows.some((row, other) => other !== index && row.positionId === positionId)) {
      errors.positionId = 'Diese Lichtposition ist mehrfach zugeordnet.';
    }

    const address = addresses[index];
    if (address == null) {
      errors.startAddress = dmxStartAddressError(widths[index]);
    } else if (addresses.some((otherAddress, other) =>
      other !== index && otherAddress !== null && address < otherAddress + widths[other] && otherAddress < address + widths[index] &&
      (universe === undefined || rows[other].universe === undefined || rows[other].universe === universe))) {
      errors.startAddress = 'Die DMX-Kanäle überlappen mit einer anderen Leuchte.';
    }
    return errors;
  });
}

export function moveRigFixture(
  rows: readonly AssignedRigPatchFields[],
  trusses: readonly RigTrussFields[],
  fixture: { id: string; startAddress?: string } & Pick<RigPatchFields, 'universe' | 'profileId' | 'frontAim'>,
  target: RigPositionRef & { fixtureId?: string }
): { rows: AssignedRigPatchFields[] } | { error: string } {
  const source = rows.find(row => row.fixtureId === fixture.id);
  const anchor = target.fixtureId && rows.find(row =>
    row.fixtureId === target.fixtureId && sameRigPosition(row, target));
  const truss = trusses.find(item => item.id === target.trussId);
  if (!truss || !configuredRigPositionIds(truss).includes(target.positionId) ||
      (target.fixtureId && !anchor) || (source && anchor === source)) {
    return { error: 'Wähle eine andere gültige Lichtposition oder Fixture-Zeile.' };
  }

  const startAddress = source?.startAddress ?? fixture.startAddress;
  if (!startAddress) return { error: 'Trage unter Fixtures zuerst eine DMX-Startadresse ein.' };
  const universe = source?.universe ?? fixture.universe;
  const profileId = source?.profileId ?? fixture.profileId;
  const frontAim = source?.frontAim ?? fixture.frontAim;
  const moved = { fixtureId: fixture.id, trussId: target.trussId, positionId: target.positionId, startAddress,
    ...(universe === undefined ? {} : { universe }), ...(profileId === undefined ? {} : { profileId }), ...(frontAim ? { frontAim } : {}) };
  const occupied = isStandardRigPosition(target.positionId) && rows.find(row => sameRigPosition(row, target));
  let next: AssignedRigPatchFields[];
  if (occupied && occupied !== source) {
    if (!source) return { error: 'Diese Lichtposition ist belegt. Wähle eine freie Position.' };
    next = rows.map(row => row === source ? moved : row === occupied
      ? { ...row, trussId: source.trussId, positionId: source.positionId } : row);
  } else {
    next = rows.filter(row => row !== source);
    if (anchor) {
      const insertAfter = source && sameRigPosition(source, target) && rows.indexOf(source) < rows.indexOf(anchor);
      next.splice(next.indexOf(anchor) + (insertAfter ? 1 : 0), 0, moved);
    } else {
      next.push(moved);
    }
  }

  const errors = validateRigPatch(next, trusses)[next.indexOf(moved)];
  const error = errors?.startAddress ?? errors?.positionId ?? errors?.fixtureId;
  return error ? { error } : { rows: next };
}
