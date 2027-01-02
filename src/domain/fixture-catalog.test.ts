import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtureCatalogFieldsSchema, fixtureCatalogSchema, FIXTURE_CATALOG_PROFILES, newCatalogFixtureId,
  type CatalogFixture } from './fixture-catalog';
import { APE_LABS_RGBW_16 } from './fixture-profile';
import { PURELIGHT_MUVY_SPOTONE_11, PURELIGHT_MUVY_SPOTONE_12 } from './purelight-muvy-spotone';

const front: CatalogFixture = {
  id: '10203040-5060-4a80-9b00-123456789abc',
  name: 'ApeLight',
  profileId: APE_LABS_RGBW_16.id
};

test('the catalog reuses the existing eight-channel profile and keeps the key on rename', () => {
  const [fixture] = fixtureCatalogSchema.parse([front]);
  const [renamed] = fixtureCatalogSchema.parse([{ ...fixture, name: '  Front links  ' }]);
  const profile = FIXTURE_CATALOG_PROFILES.find(candidate => candidate.id === renamed.profileId);
  assert.equal(profile, APE_LABS_RGBW_16);
  assert.equal(profile?.channelCount, 8);
  assert.equal(renamed.id, front.id);
  assert.equal(renamed.name, 'Front links');
  assert.equal(fixture.name, front.name);
});

test('two fixtures may share a name and a profile, but not a key', () => {
  const back = { ...front, id: '10203040-5060-4a80-9b00-123456789abd' };
  assert.deepEqual(fixtureCatalogSchema.parse([front, back]), [front, back]);
  assert.equal(fixtureCatalogSchema.safeParse([front, { ...back, id: front.id.toUpperCase() }]).success, false);
});

test('a fixture needs a valid key, a name and a known device profile', () => {
  assert.deepEqual(fixtureCatalogSchema.parse([]), []);
  for (const invalid of [{ id: 'L1' }, { name: '   ' }, { profileId: 'unknown' }]) {
    assert.equal(fixtureCatalogSchema.safeParse([{ ...front, ...invalid }]).success, false);
  }
});

test('the 12-channel SpotOne occupies all channels through address 512', () => {
  const spot = { ...front, profileId: PURELIGHT_MUVY_SPOTONE_12.id };
  assert.equal(FIXTURE_CATALOG_PROFILES.find(profile => profile.id === spot.profileId), PURELIGHT_MUVY_SPOTONE_12);
  assert.equal(fixtureCatalogSchema.parse([{ ...spot, preferredStartAddress: 501 }])[0].preferredStartAddress, 501);
  assert.equal(fixtureCatalogSchema.safeParse([{ ...spot, preferredStartAddress: 502 }]).success, false);
  assert.deepEqual(PURELIGHT_MUVY_SPOTONE_12.channels.slice(0, 4).map(channel => channel.function),
    ['pan', 'pan-fine', 'tilt', 'tilt-fine']);
  assert.deepEqual(PURELIGHT_MUVY_SPOTONE_12.channels.at(-1), { number: 12, function: 'unused' });
});

test('the 11-channel SpotOne accepts address 502 with reset on channel 11', () => {
  const spot = { ...front, profileId: PURELIGHT_MUVY_SPOTONE_11.id };
  assert.equal(fixtureCatalogSchema.parse([{ ...spot, preferredStartAddress: 502 }])[0].profileId, PURELIGHT_MUVY_SPOTONE_11.id);
  assert.equal(fixtureCatalogSchema.safeParse([{ ...spot, preferredStartAddress: 503 }]).success, false);
  assert.equal(PURELIGHT_MUVY_SPOTONE_11.channels.length, 11);
  assert.deepEqual(PURELIGHT_MUVY_SPOTONE_11.channels.at(-1), {
    number: 11, function: 'reset', ranges: [[250, 255, 'reset-hold-5-seconds']]
  });
});

test('new fixture IDs are distinct and form validation identifies both required fields', () => {
  const first = newCatalogFixtureId();
  const second = newCatalogFixtureId();
  assert.notEqual(first, second);
  assert.deepEqual(fixtureCatalogSchema.parse([{ ...front, id: first }, { ...front, id: second }]).map(({ id }) => id), [first, second]);

  const result = fixtureCatalogFieldsSchema.safeParse({ name: ' ', profileId: '' });
  assert.equal(result.success, false);
  assert.deepEqual(result.error?.issues.map(issue => issue.path), [['name'], ['profileId']]);
});
