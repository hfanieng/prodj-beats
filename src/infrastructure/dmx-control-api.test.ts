import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import test from 'node:test';
import { DmxControl } from '../application/dmx-control';
import { decodeMonitorUniverse } from '../domain/lighting-patch';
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
  assert.deepEqual(control.snapshot().spots.map(spot => spot.white), [0, 0, 0, 0, 35, 35, 35, 35, 0, 0, 0, 0]);
});

test('Backtruss fixtures are controlled independently and use their assigned DMX channels', async () => {
  const control = new DmxControl();
  assert.equal(await submit(control, '{"type":"mode","value":"manual"}'), 204);
  const expected = [
    { id: 'B1', startAddress: 65, values: [65535, 0, 0, 0] },
    { id: 'B2', startAddress: 73, values: [0, 65535, 0, 0] },
    { id: 'B3', startAddress: 81, values: [0, 0, 65535, 0] },
    { id: 'B4', startAddress: 89, values: [0, 0, 0, 65535] }
  ];
  for (const [index, parameter] of ['red', 'green', 'blue', 'white'].entries()) {
    assert.equal(await submit(control, JSON.stringify({
      type: 'level', target: expected[index]!.id, parameter, value: 100
    })), 204);
  }
  const data = control.frame(() => ({ spots: [] }));
  assert.ok(data.subarray(0, 64).every(value => value === 0));
  assert.deepEqual(decodeMonitorUniverse(data).slice(8), expected);
  assert.equal(await submit(control, '{"type":"blackout","value":true}'), 204);
  assert.ok(control.frame(() => ({ spots: [] })).every(value => value === 0));
});
