export interface ArtNetPort {
  name: string;
  direction: 'input' | 'output';
  universe: number;
  active: boolean;
}

export interface ArtNetNode {
  address: string;
  receivedAt: number;
  name: string;
  ports: ArtNetPort[];
}

export type ArtNetDiscoveryStatus =
  | { state: 'unconfigured' | 'searching' | 'busy' | 'unavailable' }
  | { state: 'complete'; checkedAt: number; nodes: ArtNetNode[] };
