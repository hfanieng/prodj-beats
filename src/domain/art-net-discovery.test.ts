import assert from 'node:assert/strict';
import test from 'node:test';
import { artNetTargets, type ArtNetPort } from './art-net-discovery';

test('Art-Net targets distinguish nodes and universes, ignoring inputs and mirrored ports', () => {
  const output = (universe: number): ArtNetPort => ({ universe, name: '', direction: 'output', active: false });
  const targets = artNetTargets([
    { address: '192.0.2.1', name: 'Node', receivedAt: 1, ports: [output(10), output(2), output(2)] },
    { address: '192.0.2.2', name: '', receivedAt: 1, ports: [output(2), output(0)] },
    { address: '192.0.2.3', name: 'Input', receivedAt: 1, ports: [{ ...output(1), direction: 'input' }] }
  ]);
  assert.deepEqual(targets.map(target => target.key), ['192.0.2.1/2', '192.0.2.1/10', '192.0.2.2/0', '192.0.2.2/2']);
  assert.equal(targets[2]?.name, '192.0.2.2');
});
