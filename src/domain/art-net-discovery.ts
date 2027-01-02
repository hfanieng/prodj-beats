import { z } from 'zod';

export const artNetUniverseSchema = z.number().int().min(0).max(32767);

export interface ArtNetPort {
  name: string;
  direction: 'input' | 'output';
  universe: number;
  active: boolean;
}

export interface ArtNetNode {
  mac?: string;
  address: string;
  receivedAt: number;
  name: string;
  ports: ArtNetPort[];
}

export type ArtNetDiscoveryStatus =
  | { state: 'unconfigured' | 'searching' | 'busy' | 'unavailable' }
  | { state: 'complete'; checkedAt: number; nodes: ArtNetNode[] };

export interface ArtNetTarget {
  address: string;
  universe: number;
  name: string;
}

// Prefer a device's reported output when it matches the configured fallback.
export function artNetTargets(nodes: ArtNetNode[], configured?: ArtNetTarget | null, saved: ArtNetTarget[] = []) {
  const targets: (ArtNetTarget & { key: string; configured?: true })[] = nodes.flatMap(({ address, name, ports }) => {
    const universes = new Set(ports.filter(port => port.direction === 'output').map(port => port.universe));
    return [...universes].sort((a, b) => a - b).map(universe => ({
      address, universe, key: `${address}/${universe}`, name: name || address
    }));
  });
  for (const candidate of configured ? [...saved, configured] : saved) {
    const key = `${candidate.address}/${candidate.universe}`;
    if (targets.some(target => target.key === key)) continue;
    if (nodes.some(node => node.address === candidate.address &&
        node.ports.some(port => port.direction === 'input' && port.universe === candidate.universe))) continue;
    targets.push({ ...candidate, key, configured: true });
  }
  return targets;
}
