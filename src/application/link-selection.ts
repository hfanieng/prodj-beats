import { workspaceSourceParams } from '../domain/live-input';
import type { InputOverview } from './input-status';

type Link = InputOverview['inputs']['prodj-link'];
type Device = Link['devices'][number];

export function linkIdentity(device: Device) {
  return device.address && device.mac ? JSON.stringify([device.address, device.mac]) : null;
}

export function selectLinkParams(params: URLSearchParams, address: string) {
  params.set('device', address);
  for (const key of ['source', ...Object.values(workspaceSourceParams)]) {
    if (params.get(key) === 'replay') params.set(key, 'prodj-link');
  }
}

// A saved URL alone never authorizes hardware selection. Only retry a selection
// made in this tab, once per connection, after the same device announces itself.
export class LinkReconnect {
  private armed = true;

  disarm() { this.armed = false; }

  take(link: Link | undefined, choice: string, saved: string | null) {
    if (!link?.connected) {
      this.armed = true;
      return;
    }
    if (link.receiving) this.disarm();
    if (!this.armed || !saved || choice === 'replay') return;
    const match = link.devices.find(device => (!choice || device.address === choice) && linkIdentity(device) === saved);
    if (!match?.address) return;
    this.disarm();
    return match.address;
  }
}
