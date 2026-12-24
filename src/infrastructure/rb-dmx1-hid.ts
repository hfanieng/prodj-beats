import { createRequire } from 'node:module';
import type { Device, HIDAsync } from 'node-hid';
import { RbDmx1Adapter } from './rb-dmx1';

const vendor = 0x2b73;
const product = 0x0022;
type NativeHandle = Pick<HIDAsync, 'read' | 'write' | 'close'>;
type Interface = Pick<Device, 'vendorId' | 'productId' | 'usagePage' | 'usage' | 'path'>;

// macOS lists multiple usages for one IOHIDDevice. Keep native paths server-side.
export function rbDmx1Paths(devices: Interface[]) {
  return [...new Set(devices.flatMap(d => d.vendorId === vendor && d.productId === product
    && d.usagePage === 0xffa0 && d.usage === 1 && d.path ? [d.path] : []))];
}

async function nativeHandle(nonExclusive: boolean): Promise<NativeHandle> {
  // Astro closes its configuration module runner before the first HTTP request.
  const hid: typeof import('node-hid') = createRequire(import.meta.url)('node-hid');
  const paths = rbDmx1Paths(await hid.devicesAsync(vendor, product));
  if (paths.length !== 1) throw new Error('Exactly one RB-DMX1 required');
  return hid.HIDAsync.open(paths[0]!, { nonExclusive });
}

async function waitForRequest(handle: NativeHandle) {
  const end = performance.now() + 1200;
  while (performance.now() < end) {
    const input = await handle.read(100);
    if (!input?.length || !input.some(Boolean)) continue;
    if (input.length === 64 && input[0] === 0 && input[1] === 0xf0
      && input.readUInt16LE(2) === 1 && input.readUInt16LE(4) === 1 && input[6] === 0x11) return input;
  }
  throw new Error('No RB-DMX1 authorization request');
}

// No keepalive, configuration or DMX writes during automatic discovery.
export async function probeRbDmx1(open = nativeHandle) {
  const handle = await open(true);
  try { await waitForRequest(handle); return Date.now(); }
  finally { await handle.close(); }
}

export interface HidChannel {
  keepAlive(): Promise<void>;
  read(timeoutMs: number): Promise<Buffer | undefined>;
  write(report: Uint8Array): Promise<void>;
}

// Only a trusted local implementation may attest a completed device exchange.
// No tokens, raw HID messages or authorization flags come from the browser.
export type RbAuthorization = (channel: HidChannel, request: Uint8Array, signal: AbortSignal) => Promise<boolean>;

export async function openRbDmx1(authorize: RbAuthorization, open = nativeHandle) {
  return RbDmx1Adapter.open(await authorizeSession(authorize, open));
}

// Close immediately, even after success. Never construct the adapter (it sets DMX timing).
export async function checkRbAuthorization(authorize: RbAuthorization, open = nativeHandle) {
  const session = await authorizeSession(authorize, open);
  await session.close();
}

async function authorizeSession(authorize: RbAuthorization, open: typeof nativeHandle) {
  const handle = await open(false);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await handle.close();
  };
  const write = async (report: Uint8Array) => {
    if (closed || report.length !== 64) throw new Error('Invalid HID write');
    // node-hid consumes a separate unnumbered report ID before the 64 payload bytes.
    const bytes = Buffer.alloc(65);
    bytes.set(report, 1);
    if (await handle.write(bytes) !== bytes.length) throw new Error('Incomplete HID write');
  };
  try {
    const request = await waitForRequest(handle);
    const deadline = AbortSignal.timeout(1500);
    let authorizing = true;
    const channel: HidChannel = {
      async keepAlive() {
        deadline.throwIfAborted();
        if (!authorizing || closed) throw new Error('Authorization ended');
        // An idle HID report has no format byte. It is not a DMX frame.
        await write(new Uint8Array(64));
      },
      async read(ms) {
        deadline.throwIfAborted();
        if (!authorizing || closed || !Number.isInteger(ms) || ms < 1 || ms > 500) throw new Error('Invalid HID read');
        return handle.read(ms);
      },
      async write(report) {
        deadline.throwIfAborted();
        if (!authorizing || report[1] !== 0xf0) throw new Error('Only authorization reports allowed');
        await write(report);
      }
    };
    const accepted = await Promise.race([
      authorize(channel, request, deadline),
      new Promise<false>(resolve => deadline.addEventListener('abort', () => resolve(false), { once: true }))
    ]);
    authorizing = false;
    if (accepted !== true) throw new Error('RB-DMX1 authorization failed');
    return { write, close };
  } catch (error) {
    await close();
    throw error;
  }
}
