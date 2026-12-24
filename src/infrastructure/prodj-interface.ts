import { execFileSync } from 'node:child_process';
import type { NetworkInterfaceInfoIPv4 } from 'node:os';

// Called once at connection time, never from the packet or rendering loop.
function readMac(name: string) {
  if (process.platform !== 'darwin' || !/^en\d+$/.test(name)) return;
  try {
    const output = execFileSync('/sbin/ifconfig', [name], { encoding: 'utf8', timeout: 1500 });
    return output.match(/^\s*ether\s+([\da-f:]+)\s*$/im)?.[1];
  } catch { return undefined; }
}

const hidden = (mac: string) => /^(00|02):00:00:00:00:00$/.test(mac);
const usable = (mac: string) => /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac) &&
  !hidden(mac) && (parseInt(mac.slice(0, 2), 16) & 1) === 0;

export function xdjMac(player: number, bytes: Uint8Array) {
  // On the XDJ-XZ, deck 2 and mixer 33 announce logical addresses.
  if (player !== 1 || bytes.length !== 6) return undefined;
  const mac = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(':');
  return usable(mac) ? mac.toUpperCase() : undefined;
}

export function targetXdjMac(value?: string) {
  const mac = value?.trim().toUpperCase();
  if (!mac) return undefined;
  if (!usable(mac)) throw new Error('PRODJ_LINK_XDJ_MAC must be a unicast MAC address (AA:BB:CC:DD:EE:FF).');
  return mac;
}

export const xdjIds = [1, 2, 33];
type Peer = { name: string; ip: { address: string }; macAddr: Uint8Array };

export function xdjAddress(devices: ReadonlyMap<number, Peer>, targetMac?: string) {
  const deck = devices.get(1);
  if (!deck || (targetMac && xdjMac(1, deck.macAddr) !== targetMac)) return;
  const address = deck.ip.address;
  if (xdjIds.every(id => {
    const peer = devices.get(id);
    return peer?.ip.address === address && /XDJ-XZ/i.test(peer.name);
  })) return address;
}

export function playerInterface(name: string, info: NetworkInterfaceInfoIPv4, value?: string, lookup = readMac) {
  if (value === undefined) {
    if (!hidden(info.mac)) return { info, source: 'system' };
    const mac = lookup(name);
    if (mac && usable(mac)) return { info: { ...info, mac: mac.toLowerCase() }, source: 'ifconfig' };
    return { info, source: 'placeholder' };
  }
  const [adapter, mac, extra] = value.trim().toLowerCase().split('=');
  if (adapter !== name.toLowerCase() || extra !== undefined || !mac || !usable(mac) ||
      (!hidden(info.mac) && info.mac.toLowerCase() !== mac)) {
    throw new Error('PRODJ_LINK_MAC must specify the selected interface and its unicast address (interface=MAC).');
  }
  return { info: { ...info, mac }, source: 'explicit' };
}

export function virtualPlayerId(value?: string): 3 | 5 {
  if (value === undefined || value.trim() === '5') return 5;
  if (value.trim() === '3') return 3;
  throw new Error('PRODJ_LINK_PLAYER must be 3 or 5.');
}
