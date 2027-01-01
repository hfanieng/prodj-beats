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
export function artNetTargets(nodes: ArtNetNode[], configured?: ArtNetTarget | null) {
  const targets: (ArtNetTarget & { key: string; configured?: true })[] = nodes.flatMap(({ address, name, ports }) => {
    const universes = new Set(ports.filter(port => port.direction === 'output').map(port => port.universe));
    return [...universes].sort((a, b) => a - b).map(universe => ({
      address, universe, key: `${address}/${universe}`, name: name || address
    }));
  });
  if (configured && !targets.some(target => target.address === configured.address && target.universe === configured.universe)
      && !nodes.some(node => node.address === configured.address &&
        node.ports.some(port => port.direction === 'input' && port.universe === configured.universe))) {
    targets.push({ ...configured, key: `${configured.address}/${configured.universe}`, configured: true });
  }
  return targets;
}
