import assert from 'node:assert/strict';
import test from 'node:test';
import { OscSenders } from './osc-senders';

test('reports OSC senders independently and consumes djay data from the selected IP only', () => {
  const osc = new OscSenders();
  assert.equal(osc.observe('192.0.2.10', 100, false), false);
  assert.equal(osc.observe('192.0.2.11', 110, true), true);
  assert.equal(osc.observe('192.0.2.12', 120, true), false);
  assert.deepEqual(osc.snapshot(120), [
    { address: '192.0.2.10', djay: false },
    { address: '192.0.2.11', djay: true },
    { address: '192.0.2.12', djay: true }
  ]);
  assert.equal(osc.select('192.0.2.10', 121), false);
  assert.equal(osc.select('192.0.2.12', 121), true);
  assert.equal(osc.observe('192.0.2.11', 130, true), false);
  assert.equal(osc.observe('192.0.2.12', 140, true), true);
  assert.deepEqual(osc.snapshot(5130), [{ address: '192.0.2.12', djay: true }]);
  assert.equal(osc.select('192.0.2.12', 5140), false);
  assert.equal(osc.observe('192.0.2.11', 5150, true), false);
});
