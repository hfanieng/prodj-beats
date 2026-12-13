import { checkRbAuthorization } from '../src/infrastructure/rb-dmx1-hid';
import { identifyProDjBeats } from '../src/infrastructure/rb-dmx1-login';

try {
  await checkRbAuthorization(identifyProDjBeats);
} catch (error) {
  console.error('RB-DMX1:', error instanceof Error ? error.message.replace(/DevSrvsID:\d+/g, 'USB') : 'USB-Fehler');
  process.exitCode = 1;
}
