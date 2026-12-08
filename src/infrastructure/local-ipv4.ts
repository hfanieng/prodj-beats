import { networkInterfaces } from 'node:os';

export function localIPv4() {
  return Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
    (entries ?? []).flatMap(info => info.family === 'IPv4' && !info.internal && info.netmask !== '255.255.255.255'
      ? [{ name, info }] : []));
}

function networkNumber(address: string, mask: string) {
  const octets = mask.split('.').map(Number);
  return address.split('.').reduce((value, octet, index) => (value << 8) | (Number(octet) & octets[index]!), 0);
}

export function interfaceForPeer(address: string, candidates = localIPv4()) {
  return candidates.filter(({ info }) => address !== info.address
    && networkNumber(address, info.netmask) === networkNumber(info.address, info.netmask))
    .sort((a, b) => Number(b.info.cidr?.split('/')[1] ?? 0) - Number(a.info.cidr?.split('/')[1] ?? 0))[0];
}
