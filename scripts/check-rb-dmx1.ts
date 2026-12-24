import assert from 'node:assert/strict';
import { encodeMonitorUniverse } from '../src/domain/lighting-patch';
import type { LightingOutputStatus } from '../src/domain/lighting-output-status';
import { readRbDmx1, RbDmx1Adapter } from '../src/infrastructure/rb-dmx1';

async function check() {
  const count = await readRbDmx1();
  console.log('RB-DMX1 · USB', count === 'unavailable' ? 'Status nicht verfügbar' : count + ' erkannt');
  // Exercise the same sink interface without opening a device or changing an output.
  const reports: Uint8Array[] = [];
  const adapter = await RbDmx1Adapter.open({
    async write(report) { if (report[1] === 0x11) reports.push(report); },
    async close() {}
  });
  let frames = 0, lit = 0, values = 0, previous = -1;
  let reference: 'Art-Net' | 'Loopback' | undefined;
  try {
    const response = await fetch('http://127.0.0.1:4325/api/lighting-output/events', { signal: AbortSignal.timeout(10000) });
    if (!response.ok || !response.body) throw new Error('Lokaler DMX-Status nicht verfügbar.');
    let pending = '';
    stream: for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const events = (pending + chunk).split('\n\n');
      pending = events.pop()!;
      for (const event of events) {
        if (!event.startsWith('data: ')) continue;
        const status: LightingOutputStatus = JSON.parse(event.slice(6));
        reference ??= status.state === 'sending' ? 'Art-Net' : 'Loopback';
        const loopback = status.dmx?.loopback;
        const frame = reference === 'Art-Net' ? status.lastFrame : loopback?.lastFrame;
        if (!frame?.length || (reference === 'Art-Net' ? status.state !== 'sending' : loopback?.failed)) {
          throw new Error('Keine aktuelle Referenz für ' + reference);
        }
        if (reference === 'Art-Net' && previous === status.sentFrames) continue;
        previous = status.sentFrames;
        const channels = encodeMonitorUniverse({ spots: frame.map(({ id, values: [r, g, b, w] }) => ({
          id, color: [r / 65535, g / 65535, b / 65535, w / 65535], intensity: 1
        })) });
        await adapter.send(0, channels);
        assert.equal(reports.length, 9);
        const payload = Buffer.concat(reports.splice(0).map(report => report.subarray(6)));
        // DMX address 1 begins at offset 1 because the first byte is the start code.
        for (const spot of frame) {
          for (const [index, value] of spot.values.entries()) {
            assert.equal(payload.readUInt16BE(spot.startAddress + 2 * index), value);
            values++;
          }
        }
        if (channels.some(Boolean)) lit++;
        if (++frames === 100) break stream;
      }
    }
    assert.equal(frames, 100, 'Zu wenige Art-Net-Frames');
    console.log(`Trockenlauf · ${reference} · ${frames} Frames, ${lit} mit Lichtwerten, ${values} RGBW-Kanalwerte identisch. Keine USB-Ausgabe.`);
  } finally { await adapter.close(); }
}

try { await check(); }
catch (error) {
  console.error('RB-DMX1 ·', error instanceof Error && error.name === 'TimeoutError'
    ? 'Zu wenige Statusmeldungen in 10 s. Laufende Wiedergabe prüfen.'
    : error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
