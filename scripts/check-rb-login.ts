import { checkRbAuthorization } from '../src/infrastructure/rb-dmx1-hid';
import { comparePioneerVendor, identifyProDjBeats } from '../src/infrastructure/rb-dmx1-login';

try {
  await checkRbAuthorization(process.argv[2] === '--pioneer-vendor' ? comparePioneerVendor : identifyProDjBeats);
} catch (error) {
  console.error('RB-DMX1:', error instanceof Error ? error.message.replace(/DevSrvsID:\d+/g, 'USB') : 'USB-Fehler');
  process.exitCode = 1;
}
