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

test('a configured fallback is available without a reply, but not for a port reported as input', () => {
  const configured = { address: '192.0.2.19', universe: 1, name: 'Showtec NET-2' };
  const fallback = { ...configured, key: '192.0.2.19/1', configured: true };
  assert.deepEqual(artNetTargets([], configured), [fallback]);
  assert.deepEqual(artNetTargets([], null), []);

  const node = { address: configured.address, name: 'Node', receivedAt: 1 };
  const port = { universe: 1, name: '', direction: 'output' as const, active: false };
  assert.deepEqual(artNetTargets([{ ...node, ports: [{ ...port, direction: 'input' }] }], configured), []);
  assert.deepEqual(artNetTargets([{ ...node, ports: [port] }], configured), [
    { address: configured.address, universe: 1, name: node.name, key: fallback.key }
  ]);
});
