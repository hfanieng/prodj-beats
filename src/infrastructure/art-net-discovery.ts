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
  private readonly sockets = new Set<Socket>();
  private timeout?: ReturnType<typeof setTimeout>;

  constructor(private readonly localAddress: string, private readonly warn: (message: string) => void,
    private readonly interfaces = localIPv4, private readonly sharePort = process.platform === 'darwin',
    private readonly open = (reuseAddr: boolean) => createSocket({ type: 'udp4', reuseAddr })) {}

  status(now: number): ArtNetDiscoveryStatus {
    if (!this.sockets.size && now >= this.next) {
      this.next = now + 30_000;
      if (this.result.state === 'complete' && now - this.result.checkedAt > 35_000) this.result = { state: 'searching' };
      this.scan();
    }
    return this.result;
  }

  private scan() {
    const interfaces = this.interfaces();
    const networks = interfaces.filter(({ info }) => !this.localAddress || info.address === this.localAddress);
    if (!networks.length) {
      this.result = { state: this.localAddress ? 'unavailable' : 'unconfigured' };
      return;
    }
    const targets = new Set(networks.map(({ info }) => subnetBroadcast(info.address, info.netmask)));
    const inventory = new ArtNetInventory();
    const local = new Set(interfaces.map(({ info }) => info.address));
    const fail = (error: NodeJS.ErrnoException) => {
      const state = error.code === 'EADDRINUSE' ? 'busy' : 'unavailable';
      if (this.result.state !== state) this.warn('[ArtPoll] ' + error.message);
      this.result = { state };
      this.close();
    };
    const listen = (address: string, ready: (socket: Socket) => void) => {
      const socket = this.open(this.sharePort);
      this.sockets.add(socket);
      socket.on('error', error => { if (this.sockets.has(socket)) fail(error); });
      socket.on('message', (packet, remote) => {
        // A local monitor can itself advertise Art-Net ports.
        if (!local.has(remote.address) && !remote.address.startsWith('127.')) inventory.accept(packet);
      });
      socket.bind(ART_NET_PORT, address, () => {
        if (this.sockets.has(socket)) ready(socket);
      });
    };
    const send = (socket: Socket) => {
      try { socket.setBroadcast(true); }
      catch (error) { fail(error as Error); return; }
      let failedTargets = 0;
      const poll = encodeArtPoll();
      for (const target of targets) {
        socket.send(poll, ART_NET_PORT, target, error => {
          if (error && this.sockets.has(socket) && ++failedTargets === targets.size) fail(error);
        });
      }
      this.timeout = setTimeout(() => {
        this.result = { state: 'complete', checkedAt: Date.now(), nodes: inventory.nodes() };
        this.close();
      }, 3000);
    };
    // macOS maps reuseAddr to SO_REUSEPORT. Keep the wildcard for legacy
    // broadcasts and prefer the selected interface for unicast replies.
    listen('0.0.0.0', wildcard => {
      if (this.sharePort && networks.length === 1) listen(networks[0]!.info.address, send);
      else send(wildcard);
    });
  }

  close() {
    clearTimeout(this.timeout);
    for (const socket of this.sockets) socket.close();
    this.sockets.clear();
  }
}
