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

// A unicast destination is one node and universe, even when several ports mirror it.
export function artNetTargets(nodes: ArtNetNode[]) {
  return nodes.flatMap(({ address, name, ports }) => {
    const universes = new Set(ports.filter(port => port.direction === 'output').map(port => port.universe));
    return [...universes].sort((a, b) => a - b).map(universe => ({
      address, universe, key: `${address}/${universe}`, name: name || address
    }));
  });
}
