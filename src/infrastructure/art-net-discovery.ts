import { createSocket, type Socket } from 'node:dgram';
import type { ArtNetDiscoveryStatus, ArtNetNode } from '../domain/art-net-discovery';
import { ART_NET_PORT, decodeArtPollReply, encodeArtPoll } from './art-net-packet';
import { localIPv4 } from './local-ipv4';

export function subnetBroadcast(address: string, mask: string) {
  const bits = mask.split('.').map(Number);
  return address.split('.').map((part, i) => Number(part) | (255 ^ bits[i]!)).join('.');
}

/** One scan replaces the previous inventory. Bound ports and repeated LAN replies share an IP. */
export class ArtNetInventory {
  private replies = new Map<string, NonNullable<ReturnType<typeof decodeArtPollReply>> & { receivedAt: number }>();

  accept(packet: Buffer, receivedAt = Date.now()) {
    const reply = decodeArtPollReply(packet);
    if (reply) this.replies.set(reply.address + '/' + reply.binding, { ...reply, receivedAt });
  }

  nodes(): ArtNetNode[] {
    const nodes = new Map<string, ArtNetNode>();
    for (const reply of [...this.replies.values()].sort((a, b) => a.binding - b.binding)) {
      const node: ArtNetNode = nodes.get(reply.address) ?? { address: reply.address, name: reply.name, receivedAt: reply.receivedAt, ports: [] };
      if (reply.mac) node.mac ??= reply.mac;
      node.receivedAt = Math.max(node.receivedAt, reply.receivedAt);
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

  constructor(private readonly localAddress: string, private readonly warn: (message: string) => void,
    private readonly interfaces = localIPv4) {}

  status(now: number): ArtNetDiscoveryStatus {
    if (!this.socket && now >= this.next) {
      this.next = now + 30_000;
      if (this.result.state === 'complete' && now - this.result.checkedAt > 35_000) this.result = { state: 'searching' };
      this.scan();
    }
    return this.result;
  }

  private scan() {
    const networks = this.interfaces().filter(({ info }) => !this.localAddress || info.address === this.localAddress);
    if (!networks.length) {
      this.result = { state: this.localAddress ? 'unavailable' : 'unconfigured' };
      return;
    }
    const targets = new Set(networks.map(({ info }) => subnetBroadcast(info.address, info.netmask)));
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
      let failedTargets = 0;
      const poll = encodeArtPoll();
      for (const target of targets) {
        socket.send(poll, ART_NET_PORT, target, error => {
          if (error && ++failedTargets === targets.size) fail(error);
        });
      }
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
