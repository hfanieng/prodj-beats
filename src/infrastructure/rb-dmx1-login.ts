import { randomBytes } from 'node:crypto';
import type { RbAuthorization } from './rb-dmx1-hid';

// Only identify this application. No third-party credentials or output settings.
function introduction() {
  const report = Buffer.alloc(64);
  const nonce = [...randomBytes(8)].flatMap(byte => [byte >>> 4, byte & 15]);
  const fields = [Buffer.from('solarcs'), Buffer.from('ProDJ Beats'), nonce];
  report.set([0, 0xf0, 1, 0, 1, 0, 0x12]);
  let offset = 8;
  for (const [index, field] of fields.entries()) {
    report.set([index + 1, field.length + 2, ...field], offset);
    offset += field.length + 2;
  }
  report[7] = offset - 6;
  return report;
}

// Diagnostic only. Neither a challenge nor silence is permission to send DMX.
export const identifyProDjBeats: RbAuthorization = async (channel, _request, signal) => {
  await channel.write(introduction());
  const end = performance.now() + 1000;
  let repeated = false;
  while (performance.now() < end) {
    signal.throwIfAborted();
    const response = await channel.read(100);
    if (!response || response.length !== 64 || response[0] !== 0 || response[1] !== 0xf0 ||
        response.readUInt16LE(2) !== 1 || response.readUInt16LE(4) !== 1 ||
        response[7] < 2 || response[7] > 58) continue;
    if (response[6] === 0x11) repeated = true;
    else if (response[6] === 0x13) throw new Error('Geräteantwort erhalten. Eigener Anmeldenachweis für ProDJ Beats fehlt.');
    else throw new Error('Unerwartete Antwort auf die Client-Kennung. Keine bestätigte Anmeldung.');
  }
  throw new Error(repeated ? 'Erneute Anmeldeanfrage statt Bestätigung.' : 'Keine Antwort auf die Client-Kennung.');
};
