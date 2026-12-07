import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DmxControl } from '../application/dmx-control';
import { handleDmxControl } from './dmx-control-api';

async function submit(control: DmxControl, body: string, origin = 'http://localhost:4325', method = 'POST',
  contentType = 'application/json') {
  const request = Object.assign(Readable.from([body]), {
    method, headers: { host: 'localhost:4325', origin, 'content-type': contentType }, socket: {}
  });
  let code = 0;
  const response = { writeHead(status: number) { code = status; }, end() {}, setHeader() {} };
  await handleDmxControl(request as unknown as IncomingMessage, response as unknown as ServerResponse, control);
  return code;
}

test('DMX commands require an allowed origin, bounded JSON, and valid commands', async () => {
  const control = new DmxControl();
  const manual = '{"type":"mode","value":"manual"}';
  const level = '{"type":"level","target":"right","parameter":"white","value":35}';
  assert.equal(await submit(control, manual, 'https://other.example'), 403);
  assert.equal(await submit(control, manual, undefined, 'GET'), 405);
  assert.equal(await submit(control, manual, undefined, undefined, 'text/plain'), 415);
  assert.equal(await submit(control, manual + ' '.repeat(1024)), 413);
  assert.equal(await submit(control, '{'), 400);
  assert.equal(await submit(control, level.replace('35', '101')), 400);
  assert.equal(await submit(control, level.replace('right', 'missing')), 400);
  assert.equal(await submit(control, level), 409);
  assert.equal(control.snapshot().mode, 'automatic');
  assert.equal(await submit(control, manual), 204);
  assert.equal(await submit(control, level), 204);
  assert.deepEqual(control.snapshot().spots.map(spot => spot.white), [0, 0, 0, 0, 35, 35, 35, 35]);
});
