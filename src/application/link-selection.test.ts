import test from 'node:test';
import assert from 'node:assert/strict';
import { LinkReconnect, linkIdentity, selectLinkParams } from './link-selection';
import { assessInput } from './input-status';
import { ProDjLinkSession } from './session';

const address = '192.0.2.1';
const device = { address, mac: '02:00:00:00:00:01', name: 'XDJ-XZ', players: [] };
const saved = linkIdentity(device);

function announced() {
  const session = new ProDjLinkSession();
  session.applyRaw({ type: 'device', version: 2, ms: 1, payload: { ...device, player: 1, active: true } });
  return assessInput({ snapshot: session.snapshot(), status: 'live' }, 2);
}

test('reconnects once when the same receiver restarts and the dropdown value stays unchanged', () => {
  const reconnect = new LinkReconnect();
  const link = announced();
  assert.equal(reconnect.take({ ...link, receiving: true }, address, saved), undefined);
  assert.equal(reconnect.take(link, address, saved), undefined);
  assert.equal(reconnect.take(undefined, address, saved), undefined);
  assert.equal(reconnect.take({ ...link, devices: [] }, address, saved), undefined);
  assert.equal(reconnect.take(link, address, saved), address);
  assert.equal(reconnect.take(link, address, saved), undefined);
  reconnect.take({ ...link, connected: false }, address, saved);
  assert.equal(reconnect.take(link, address, saved), address);
});

test('URL, replay, replaced hardware and incomplete announcements cannot trigger a selection', () => {
  const reconnect = new LinkReconnect();
  const link = announced();
  assert.equal(reconnect.take(link, address, null), undefined);
  assert.equal(reconnect.take(link, 'replay', saved), undefined);
  assert.equal(reconnect.take(link, '192.0.2.2', saved), undefined);
  assert.equal(reconnect.take(link, address, linkIdentity({ ...device, mac: '02:00:00:00:00:02' })), undefined);
  assert.equal(linkIdentity({ ...device, mac: undefined }), null);
  assert.equal(reconnect.take(link, '', saved), address);
});

test('selecting a device replaces replay on reload but preserves OSC and disabled views', () => {
  const params = new URLSearchParams('source=replay&lightingSource=replay&decksSource=djay-osc');
  selectLinkParams(params, address);
  assert.equal(params.get('device'), address);
  assert.equal(params.get('source'), 'prodj-link');
  assert.equal(params.get('lightingSource'), 'prodj-link');
  assert.equal(params.get('decksSource'), 'djay-osc');
  params.set('lightingSource', 'off');
  selectLinkParams(params, address);
  assert.equal(params.get('lightingSource'), 'off');
});
