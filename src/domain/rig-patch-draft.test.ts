import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_RIG, riggingGroups } from './rig';
import { configuredRigPositionIds, defaultRigPatchFields, moveRigFixture, sameRigPosition, validateRigDraft, validateRigPatch } from './rig-patch-draft';

const defaultRows = DEFAULT_RIG.fixtures.map(({ positionId, startAddress }) => ({
  name: positionId, positionId, startAddress: String(startAddress)
}));

test('a change of truss or position at the same address still requires DMX apply', () => {
  const active = { trussId: 'front', positionId: 'L1', startAddress: '161' };
  const movedTruss = { ...active, trussId: 'mid' };
  const movedPosition = { ...active, positionId: 'L2' };
  assert.equal(sameRigPosition(active, { ...active }), true);
  assert.equal(sameRigPosition(active, movedTruss), false);
  assert.equal(sameRigPosition(active, movedPosition), false);
});

test('the default patch and adjacent eight-channel blocks are valid up to channel 512', () => {
  assert.deepEqual(validateRigPatch(defaultRows), defaultRows.map(() => ({})));
  assert.deepEqual(validateRigPatch([
    { ...defaultRows[0], startAddress: '497' },
    { ...defaultRows[1], startAddress: '505' }
  ]), [{}, {}]);
});

test('default trusses group the existing positions and draft validation rejects unknown trusses and duplicate names', () => {
  const { trusses, fixtures } = defaultRigPatchFields();
  assert.deepEqual(fixtures.map(fixture => fixture.trussId), [...Array(8).fill('front'), ...Array(4).fill('back')]);
  assert.deepEqual(validateRigDraft(trusses, fixtures), { trusses: [undefined, undefined], fixtures: fixtures.map(() => ({})) });

  const errors = validateRigDraft([...trusses, { id: 'side', name: ' fronttruss ' }], [
    { ...fixtures[0], trussId: 'unknown' }
  ]);
  assert.ok(errors.trusses[0]);
  assert.equal(errors.trusses[1], undefined);
  assert.ok(errors.trusses[2]);
  assert.ok(errors.fixtures[0].trussId);
});

test('rigging shows ordered left and right areas at the front and direct positions at the back', () => {
  const front = DEFAULT_RIG.fixtures.filter(fixture => fixture.trussId === 'front').reverse();
  const back = DEFAULT_RIG.fixtures.filter(fixture => fixture.trussId === 'back');
  const groups = riggingGroups('front', front);
  assert.deepEqual(groups.areas.map(area => [area.label, area.fixtures.map(fixture => fixture.positionId)]), [
    ['Links', ['L1', 'L2', 'L3', 'L4']], ['Rechts', ['R1', 'R2', 'R3', 'R4']]
  ]);
  assert.deepEqual(groups.direct, []);
  assert.deepEqual(riggingGroups('back', back), { areas: [], direct: back });
  assert.deepEqual(riggingGroups('front', [...front, back[0]]).direct, [back[0]]);
  assert.deepEqual(riggingGroups('side', [front[0]]), { areas: [], direct: [front[0]] });
});

test('fixture placement offers only the built-in or custom positions configured for the chosen truss', () => {
  const [front, back] = defaultRigPatchFields().trusses;
  assert.deepEqual(configuredRigPositionIds(front), ['L1', 'L2', 'L3', 'L4', 'R1', 'R2', 'R3', 'R4']);
  assert.deepEqual(configuredRigPositionIds(back), ['B1', 'B2', 'B3', 'B4']);
  const side = { id: 'side', name: 'Seitentraverse' };
  assert.deepEqual(configuredRigPositionIds(side), []);
  assert.deepEqual(configuredRigPositionIds({ ...side, positions: [{ id: 'Mitte', sourceId: 'B1' }] }), ['Mitte']);
});

test('blank fields, unknown positions and invalid start addresses receive field errors', () => {
  const [blank] = validateRigPatch([{ name: ' ', positionId: '', startAddress: '' }]);
  assert.deepEqual(Object.keys(blank), ['name', 'positionId', 'startAddress']);
  for (const startAddress of ['0', '506', '-1', '1.5', '1e2', 'Infinity']) {
    const [error] = validateRigPatch([{ ...defaultRows[0], positionId: 'L5', startAddress }]);
    assert.deepEqual(Object.keys(error), ['positionId', 'startAddress']);
  }
});

test('overlapping blocks and duplicate positions mark both affected rows and clear when resolved', () => {
  const first = defaultRows[0];
  const second = { ...defaultRows[1], positionId: first.positionId, startAddress: '8' };
  const third = defaultRows[2];
  const conflicts = validateRigPatch([first, second, third]);
  assert.deepEqual(conflicts.map(error => Object.keys(error)), [['positionId', 'startAddress'], ['positionId', 'startAddress'], []]);
  assert.deepEqual(validateRigPatch([first, { ...second, startAddress: '9', positionId: 'L2' }, third]), [{}, {}, {}]);
  assert.deepEqual(validateRigPatch([second, third]), [{}, {}]);
});

test('rig moves place a catalog fixture, reorder a shared position and preserve DMX addresses', () => {
  const trusses = [
    { id: 'front', name: 'Front' },
    { id: 'mid', name: 'Mid', positions: [{ id: 'Mitte', sourceId: 'B1' as const }] }
  ];
  const first = { fixtureId: 'first', trussId: 'front', positionId: 'L1', startAddress: '1' };
  const middle = { trussId: 'mid', positionId: 'Mitte' };
  const second = { fixtureId: 'second', ...middle, startAddress: '9' };
  assert.deepEqual(moveRigFixture([first], trusses, { id: 'second', startAddress: '9' }, middle), { rows: [first, second] });
  const moved = { ...first, ...middle };
  assert.deepEqual(moveRigFixture([first, second], trusses, { id: 'first' }, middle), { rows: [second, moved] });
  assert.deepEqual(moveRigFixture([second, moved], trusses, { id: 'second' }, { ...middle, fixtureId: 'first' }),
    { rows: [moved, second] });
  assert.deepEqual(moveRigFixture([second, moved], trusses, { id: 'first' }, { ...middle, fixtureId: 'second' }),
    { rows: [moved, second] });
  assert.match((moveRigFixture([first], trusses, { id: 'third', startAddress: '2' }, middle) as { error: string }).error, /überlappen/);
});

test('moving to an occupied standard position swaps placed fixtures and rejects an unplaced fixture', () => {
  const trusses = defaultRigPatchFields().trusses;
  const first = { fixtureId: 'first', trussId: 'front', positionId: 'L1', startAddress: '1' };
  const second = { fixtureId: 'second', trussId: 'back', positionId: 'B1', startAddress: '9' };
  assert.deepEqual(moveRigFixture([first, second], trusses, { id: 'first' }, second), { rows: [
    { ...first, trussId: 'back', positionId: 'B1' },
    { ...second, trussId: 'front', positionId: 'L1' }
  ] });
  assert.deepEqual(moveRigFixture([first, second], trusses, { id: 'third', startAddress: '17' }, second),
    { error: 'Diese Lichtposition ist belegt. Wähle eine freie Position.' });
});
