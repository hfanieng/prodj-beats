import assert from 'node:assert/strict';
import test from 'node:test';
import { mediaSlotLabel } from './media-slot';

test('XDJ-XZ track and database logs use physical USB ports', () => {
  for (const slot of ['SD', 'SD_SLOT']) assert.equal(mediaSlotLabel('XDJ-XZ', slot), 'USB 1');
  for (const slot of ['USB', 'USB_SLOT']) assert.equal(mediaSlotLabel('XDJ-XZ', slot), 'USB 2');
  assert.equal(mediaSlotLabel('XDJ-XZ', 'COLLECTION'), 'COLLECTION');
  assert.equal(mediaSlotLabel('CDJ-2000', 'SD_SLOT'), 'SD_SLOT');
  assert.equal(mediaSlotLabel(undefined, 'USB_SLOT'), 'USB_SLOT');
});
