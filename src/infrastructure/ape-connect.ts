import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { ApeConnectStatus } from '../application/input-status';

const run = promisify(execFile);
const report = z.object({
  SPBluetoothDataType: z.array(z.object({
    controller_properties: z.object({ controller_state: z.enum(['attrib_on', 'attrib_off']) }),
    device_connected: z.array(z.record(z.string(), z.unknown())).optional()
  })).nonempty()
});

export function parseApeConnect(data: unknown): ApeConnectStatus {
  const result = report.safeParse(data);
  if (!result.success) return 'unavailable';
  const controllers = result.data.SPBluetoothDataType.filter(row => row.controller_properties.controller_state === 'attrib_on');
  if (!controllers.length) return 'off';
  // Only expose connected devices matching the observed CONNECT model and BLE service.
  const devices = controllers.flatMap(row => row.device_connected ?? []).flatMap(device =>
    Object.entries(device).filter(([name, details]) =>
      /^APE-9-0-\d+$/.test(name) && details && typeof details === 'object' && 'device_services' in details &&
      typeof details.device_services === 'string' && /\bBLE\b/.test(details.device_services)
    ).map(([name]) => name));
  return [...new Set(devices)].sort();
}

export async function readApeConnect(): Promise<ApeConnectStatus> {
  if (process.platform !== 'darwin') return 'unavailable';
  try {
    const { stdout } = await run('/usr/sbin/system_profiler', ['SPBluetoothDataType', '-json'], { timeout: 4000 });
    return parseApeConnect(JSON.parse(stdout));
  } catch {
    return 'unavailable';
  }
}
