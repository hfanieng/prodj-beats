import { z } from 'zod';
import { APE_LABS_RGBW_16 } from './fixture-profile';
import { fixtureCatalogSchema, fixtureIdSchema } from './fixture-catalog';
import { DEFAULT_RIG, RIG_POSITIONS, defaultTrussId } from './rig';

export interface RigPatchFields {
  name?: string;
  fixtureId?: string;
  positionId: string;
  startAddress: string;
}

const channelCount = APE_LABS_RGBW_16.channelCount;
const lastStartAddress = 512 - channelCount + 1;
export const rigFixtureNameLimit = 80;

export interface RigTrussFields { id: string; name: string }
export interface AssignedRigPatchFields extends RigPatchFields { trussId: string }

export const defaultRigPatchFields = (): RigPatchState['saved'] => ({
  trusses: DEFAULT_RIG.trusses.map(truss => ({ ...truss })),
  fixtures: DEFAULT_RIG.fixtures.map(({ positionId, trussId, startAddress }) => ({
    name: positionId, positionId, trussId, startAddress: String(startAddress)
  }))
});

const fixtureFields = z.object({
  name: z.string().trim().min(1).max(rigFixtureNameLimit).optional(), fixtureId: fixtureIdSchema.optional(),
  positionId: z.enum(RIG_POSITIONS),
  startAddress: z.string().trim().transform(value => /^\d+$/.test(value) ? String(Number(value)) : value)
});
const trussId = z.string().min(1).max(80);
const patchSchema = z.object({
  trusses: z.array(z.object({ id: trussId, name: z.string().trim().min(1).max(rigFixtureNameLimit) })),
  fixtures: z.array(fixtureFields.extend({ trussId })).max(RIG_POSITIONS.length)
}).refine(({ trusses, fixtures }) => {
  const errors = validateRigDraft(trusses, fixtures);
  return new Set(trusses.map(truss => truss.id)).size === trusses.length
    && errors.trusses.every(error => !error) && errors.fixtures.every(error => !Object.keys(error).length);
});

// Old files stored the fixtures directly under saved/active, without physical groups.
const legacyPatch = z.array(fixtureFields).max(RIG_POSITIONS.length).transform((fixtures): z.input<typeof patchSchema> => ({
  trusses: DEFAULT_RIG.trusses.map(truss => ({ ...truss })),
  fixtures: fixtures.map(fixture => ({ ...fixture, trussId: defaultTrussId(fixture.positionId) }))
})).pipe(patchSchema);

const storedPatch = z.union([patchSchema, legacyPatch]);
export const rigPatchCommandSchema = z.object({ action: z.enum(['save', 'apply']), patch: patchSchema, expectedSaved: patchSchema.optional() });
export const rigPatchStateSchema = z.object({ saved: storedPatch, active: storedPatch, catalog: fixtureCatalogSchema.optional() });
export type RigPatchState = z.infer<typeof rigPatchStateSchema>;

export function validateRigDraft(trusses: readonly RigTrussFields[], fixtures: readonly AssignedRigPatchFields[]) {
  const names = trusses.map(truss => truss.name.trim().toLowerCase());
  const fixtureErrors = validateRigPatch(fixtures);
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

export function validateRigPatch(rows: readonly RigPatchFields[]) {
  const addresses = rows.map(({ startAddress }) => {
    const text = startAddress.trim();
    const address = Number(text);
    return /^\d+$/.test(text) && address >= 1 && address <= lastStartAddress ? address : null;
  });

  return rows.map(({ name, positionId, fixtureId }, index) => {
    const errors: Partial<Record<keyof RigPatchFields, string>> = {};
    if (fixtureId) {
      if (rows.some((row, other) => other !== index && row.fixtureId === fixtureId)) errors.fixtureId = 'Dieses Fixture ist bereits platziert.';
    } else if (!name?.trim()) errors.name = 'Gib der Leuchte einen Namen.';
    else if (name.trim().length > rigFixtureNameLimit) errors.name = `Maximal ${rigFixtureNameLimit} Zeichen.`;
    if (!RIG_POSITIONS.some(position => position === positionId)) {
      errors.positionId = 'Wähle eine Lichtposition.';
    } else if (rows.some((row, other) => other !== index && row.positionId === positionId)) {
      errors.positionId = 'Diese Lichtposition ist mehrfach zugeordnet.';
    }

    const address = addresses[index];
    if (address == null) {
      errors.startAddress = `Gib eine ganze Zahl von 1 bis ${lastStartAddress} ein.`;
    } else if (addresses.some((otherAddress, other) =>
      other !== index && otherAddress !== null && Math.abs(otherAddress - address) < channelCount)) {
      errors.startAddress = 'Die acht DMX-Kanäle überlappen mit einer anderen Leuchte.';
    }
    return errors;
  });
}
