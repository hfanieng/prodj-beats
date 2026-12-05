import { createSocket, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import type { ArtNetDiscoveryStatus, ArtNetNode } from '../domain/art-net-discovery';
import { ART_NET_PORT, decodeArtPollReply, encodeArtPoll } from './art-net-packet';

export function subnetBroadcast(address: string, mask: string) {
  const bits = mask.split('.').map(Number);
  return address.split('.').map((part, i) => Number(part) | (255 ^ bits[i]!)).join('.');
}

/** One scan replaces the previous inventory. Bound ports and repeated LAN replies share an IP. */
export class ArtNetInventory {
  private replies = new Map<string, NonNullable<ReturnType<typeof decodeArtPollReply>>>();

  accept(packet: Buffer) {
    const reply = decodeArtPollReply(packet);
    if (reply) this.replies.set(reply.address + '/' + reply.binding, reply);
  }

  nodes(): ArtNetNode[] {
    const nodes = new Map<string, ArtNetNode>();
    for (const reply of [...this.replies.values()].sort((a, b) => a.binding - b.binding)) {
      const node = nodes.get(reply.address) ?? { address: reply.address, name: reply.name, ports: [] };
      node.ports.push(...reply.ports);
      nodes.set(reply.address, node);
    }
    return [...nodes.values()].sort((a, b) => a.address.localeCompare(b.address, 'en', { numeric: true }));
  }
}

/** Share one short discovery window across browsers. Older devices broadcast
 * replies to 255.255.255.255, so binding only the local unicast IP misses them. */
export class ArtNetDiscovery {
  private result: ArtNetDiscoveryStatus = { state: 'searching' };
  private next = 0;
  private socket?: Socket;
  private timeout?: ReturnType<typeof setTimeout>;

  constructor(private readonly localAddress: string, private readonly warn: (message: string) => void) {}

  status(now: number): ArtNetDiscoveryStatus {
    if (!this.localAddress) return { state: 'unconfigured' };
    if (!this.socket && now >= this.next) {
      this.next = now + 30_000;
      if (this.result.state === 'complete' && now - this.result.checkedAt > 35_000) this.result = { state: 'searching' };
      this.scan();
    }
    return this.result;
  }

  private scan() {
    const network = Object.values(networkInterfaces()).flat().find(entry =>
      entry?.family === 'IPv4' && !entry.internal && entry.address === this.localAddress);
    if (!network || network.netmask === '255.255.255.255') {
      this.result = { state: 'unavailable' };
      return;
    }
    const target = subnetBroadcast(network.address, network.netmask);
    const inventory = new ArtNetInventory();
    const socket = this.socket = createSocket('udp4');
    const fail = (error: NodeJS.ErrnoException) => {
      if (this.socket !== socket) return;
      const state = error.code === 'EADDRINUSE' ? 'busy' : 'unavailable';
      if (this.result.state !== state) this.warn('[ArtPoll] ' + error.message);
      this.result = { state };
      this.close();
    };
    socket.on('error', fail);
    socket.on('message', packet => inventory.accept(packet));
    socket.bind(ART_NET_PORT, '0.0.0.0', () => {
      try { socket.setBroadcast(true); }
      catch (error) { fail(error as Error); return; }
      socket.send(encodeArtPoll(), ART_NET_PORT, target, error => {
        if (error) fail(error);
      });
    });
    this.timeout = setTimeout(() => {
      this.result = { state: 'complete', checkedAt: Date.now(), nodes: inventory.nodes() };
      this.close();
    }, 3000);
  }

  close() {
    clearTimeout(this.timeout);
    this.socket?.close();
    this.socket = undefined;
  }
}
