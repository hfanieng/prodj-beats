import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import type { Noble, Peripheral } from '@stoprocent/noble';

const uart = '6e400001b5a3f393e0a9e50e24dcca9e';
const tx = '6e400002b5a3f393e0a9e50e24dcca9e';
const rx = '6e400003b5a3f393e0a9e50e24dcca9e';

export interface ApeLink {
  write(bytes: Uint8Array): Promise<void>;
  writeWithoutResponse?(bytes: Uint8Array): Promise<void>;
  close(): void;
}

async function timed<T>(operation: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('BLE timeout')), 8000);
    })]);
  } finally { clearTimeout(timer); }
}

export class ApeBle {
  private devices = new Map<string, Peripheral>();

  async scan() {
    this.devices.clear();
    if (process.platform !== 'darwin') throw new Error('Requires macOS');
    // Load native CoreBluetooth only after an explicit scan request.
    const radio: Noble = createRequire(import.meta.url)('@stoprocent/noble');
    await radio.waitForPoweredOnAsync(4000);
    const collect = (device: Peripheral) => {
      const name = device.advertisement.localName;
      if (name && /^APE-9-0-\d+$/.test(name)) this.devices.set(name, device);
    };
    radio.on('discover', collect);
    try {
      await timed(radio.startScanningAsync([], false));
      await delay(4500);
    } finally {
      radio.removeListener('discover', collect);
      await timed(radio.stopScanningAsync());
    }
    return [...this.devices.keys()].sort();
  }

  async connect(name: string, lost: () => void, receive: (data: Uint8Array) => void): Promise<ApeLink> {
    const device = this.devices.get(name);
    if (!device) throw new Error('Unknown CONNECT');
    const close = () => {
      device.removeListener('disconnect', lost);
      device.disconnect();
    };
    device.once('disconnect', lost);
    try {
      await timed(device.connectAsync());
      const { characteristics } = await timed(device.discoverSomeServicesAndCharacteristicsAsync([uart], [tx, rx]));
      const writer = characteristics.find(item => item.uuid === tx);
      const reader = characteristics.find(item => item.uuid === rx);
      if (!writer || !reader) throw new Error('Nordic UART missing');
      const onData = (data: Buffer) => receive(data);
      await timed(reader.subscribeAsync());
      reader.on('data', onData);
      const cleanup = () => reader.removeListener('data', onData);
      device.once('disconnect', cleanup);
      return {
        write: bytes => timed(writer.writeAsync(Buffer.from(bytes), false)),
        // Noble on macOS reports maximumWriteValueLengthForType without response as mtu.
        writeWithoutResponse: writer.properties.includes('writeWithoutResponse') && (device.mtu ?? 0) >= 34
          ? bytes => timed(writer.writeAsync(Buffer.from(bytes), true)) : undefined,
        close: () => {
          cleanup();
          device.removeListener('disconnect', cleanup);
          close();
        }
      };
    } catch (error) {
      close();
      throw error;
    }
  }
}
