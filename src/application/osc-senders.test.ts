import assert from 'node:assert/strict';
import test from 'node:test';
import { OscSenders } from './osc-senders';

test('reports OSC senders independently and consumes djay data from the selected IP only', () => {
  const osc = new OscSenders();
  assert.equal(osc.observe('192.0.2.10', 100, false), false);
  assert.equal(osc.observe('192.0.2.11', 110, true), true);
  assert.equal(osc.observe('192.0.2.12', 120, true), false);
  assert.deepEqual(osc.snapshot(120), [
    { address: '192.0.2.10', seenAt: 100, djay: false },
    { address: '192.0.2.11', seenAt: 110, djay: true },
    { address: '192.0.2.12', seenAt: 120, djay: true }
  ]);
  assert.equal(osc.select('192.0.2.10', 121), false);
  assert.equal(osc.select('192.0.2.12', 121), true);
  assert.equal(osc.observe('192.0.2.11', 130, true), false);
  assert.equal(osc.observe('192.0.2.12', 140, true), true);
  assert.deepEqual(osc.snapshot(5130), [{ address: '192.0.2.12', seenAt: 140, djay: true }]);
  assert.equal(osc.select('192.0.2.12', 5140), false);
  assert.equal(osc.observe('192.0.2.11', 5150, true), true);
});

test('switches to local deck data after external transport stops, even while the external mixer is sending', () => {
  const osc = new OscSenders();
  const external = '192.0.2.11';
  const local = '127.0.0.1';
  assert.equal(osc.observe(external, 100, true, true), true);
  assert.equal(osc.observe(local, 200, true, true), false);
  assert.equal(osc.observe(external, 1550, true), true);
  assert.equal(osc.observe(local, 1599, true, true), false);
  assert.equal(osc.observe(local, 1600, true, true), true);
  assert.equal(osc.selected, local);
  assert.equal(osc.observe(external, 1610, true, true), false);
  osc.expireSelection(6600);
  assert.equal(osc.selected, null);
});
