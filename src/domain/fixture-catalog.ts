import { z } from 'zod';
import { artNetUniverseSchema } from './art-net-discovery';
import { APE_LABS_RGBW_16, parseDmxStartAddress } from './fixture-profile';
import { PURELIGHT_MUVY_SPOTONE_11, PURELIGHT_MUVY_SPOTONE_12, spotOneAimSchema, type SpotOneAim } from './purelight-muvy-spotone';

export const FIXTURE_CATALOG_PROFILES = Object.freeze([APE_LABS_RGBW_16, PURELIGHT_MUVY_SPOTONE_11, PURELIGHT_MUVY_SPOTONE_12]);

export const fixtureCatalogProfile = (id: string) => FIXTURE_CATALOG_PROFILES.find(profile => profile.id === id);
export function fixtureDmxBlockReason({ profileId, universe, frontAim }: {
  profileId?: string; universe?: number; frontAim?: SpotOneAim;
}): string | undefined {
  if (profileId === undefined || profileId === APE_LABS_RGBW_16.id) return;
  if (profileId !== PURELIGHT_MUVY_SPOTONE_11.id) return 'DMX-Ausgabe für dieses Profil folgt.';
  if (universe === undefined) return 'Art-Net-Universum in Fixtures zuordnen.';
  if (!frontAim) return 'Geprüfte Frontposition in Fixtures eintragen.';
}
export const fixtureProfileIdSchema = z.literal(FIXTURE_CATALOG_PROFILES.map(profile => profile.id), 'Wähle ein Geräteprofil.');

export const fixtureCatalogFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Gib dem Fixture einen Namen.'),
  profileId: fixtureProfileIdSchema,
  universe: artNetUniverseSchema.optional(),
  frontAim: spotOneAimSchema.optional()
});

export const fixtureIdSchema = z.uuid().toLowerCase();
const fixtureCatalogEntrySchema = fixtureCatalogFieldsSchema.extend({
  id: fixtureIdSchema,
  preferredStartAddress: z.number().int().optional()
}).refine(({ profileId, preferredStartAddress }) => {
  const profile = fixtureCatalogProfile(profileId);
  return preferredStartAddress === undefined || Boolean(profile && parseDmxStartAddress(String(preferredStartAddress), profile.channelCount));
}, { path: ['preferredStartAddress'] }).readonly();

export const fixtureCatalogSchema = z.array(fixtureCatalogEntrySchema)
  .refine(fixtures => new Set(fixtures.map(fixture => fixture.id)).size === fixtures.length, {
    message: 'Fixture IDs must be unique'
  })
  .readonly();

export type CatalogFixture = z.infer<typeof fixtureCatalogEntrySchema>;

const fixtureUpdateFields = { fixture: fixtureCatalogEntrySchema, expectedFields: fixtureCatalogFieldsSchema };

export const fixtureCatalogCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create'), fixture: fixtureCatalogEntrySchema }),
  z.object({ action: z.literal('update'), ...fixtureUpdateFields }),
  z.object({ action: z.literal('update-address'), ...fixtureUpdateFields, address: z.object({
    previous: z.string(), value: z.string()
  }) }),
  z.object({ action: z.literal('update-preferred-address'), ...fixtureUpdateFields, previous: z.number().nullable() }),
  z.object({ action: z.literal('remove'), id: fixtureIdSchema })
]);

export const fixtureCatalogStateSchema = z.object({ fixtures: fixtureCatalogSchema, placedIds: z.array(fixtureIdSchema) });

export function newCatalogFixtureId(): string {
  // getRandomValues also works when the local app is served over LAN HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
