// The XDJ-XZ reuses the SD and USB protocol codes for its two physical USB ports.
export function mediaSlotLabel(device: string | undefined, slot: string) {
  if (/^XDJ-XZ$/i.test(device?.trim() ?? '')) {
    if (slot === 'SD_SLOT' || slot === 'SD') return 'USB 1';
    if (slot === 'USB_SLOT' || slot === 'USB') return 'USB 2';
  }
  return slot;
}
