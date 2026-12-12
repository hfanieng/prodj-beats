import assert from 'node:assert/strict';
import test from 'node:test';
import type { ApeAction } from '../domain/ape-lights';
import { ApeFaders, standlight } from './ape-faders';

test('Ape faders initialize standlight and retain the latest color and dimmer during a drag', async () => {
  const faders = new ApeFaders();
  const writes: ApeAction[] = [];
  const send = async (action: ApeAction) => { writes.push(action); };
  const drag = faders.update(standlight(1, [25, 0, 0, 0, 10]), send);
  faders.update(standlight(1, [45, 0, 0, 0, 10]), send);
  faders.update(standlight(1, [100, 50, 0, 25, 80]), send);
  await drag;
  await faders.update(standlight(1, [100, 50, 0, 25, 80]), send);
  assert.deepEqual(writes, [
    { type: 'static', group: 1, values: [64, 0, 0, 0], percent: 10 },
    { type: 'send', frame: { type: 'dimmer', group: 1, percent: 80 } },
    { type: 'send', frame: { type: 'rgbw', group: 1, values: [255, 128, 0, 64] } }
  ]);
  const other = standlight(2, [0, 100, 0, 0, 10]);
  await faders.update(other, send);
  assert.deepEqual(writes.at(-1), other);
});

test('release discards unsent edits and a failure requires new initialization', async () => {
  const faders = new ApeFaders();
  const writes: ApeAction[] = [];
  const send = async (action: ApeAction) => { writes.push(action); };
  const start = standlight(1, [0, 0, 0, 0, 0]);
  const end = standlight(1, [50, 0, 0, 0, 10]);
  const drag = faders.update(start, send);
  faders.update(end, send);
  faders.reset();
  await drag;
  assert.deepEqual(writes, [start]);
  await faders.update(end, send);
  await assert.rejects(faders.update(start, async () => { throw new Error('lost'); })!, /lost/);
  await faders.update(start, send);
  assert.deepEqual(writes, [start, end, start]);
});
