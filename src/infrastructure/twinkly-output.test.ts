import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TwinklyOutput } from './twinkly-output';
import { ProDjLinkSession } from '../application/session';
import { connectionCommandSchema } from '../domain/connection-command';
import type { FanCue } from '../application/twinkly-clock';

const control = () => ({ mode: 'automatic' as const, blackout: false, master: 75 });

test('Twinkly accepts a switch only, with a server-configured address', () => {
  const cmd = { type: 'twinkly', enabled: true };
  assert.ok(connectionCommandSchema.safeParse(cmd).success);
  assert.equal(connectionCommandSchema.safeParse({ ...cmd, address: '192.0.2.1' }).success, false);
  assert.equal(new TwinklyOutput(undefined, control).enable(), false);
  assert.equal(new TwinklyOutput('bad', control).enable(), false);
});

test('one shared sender follows beats, blackout and disconnect, then waits for restoration', async () => {
  let starts = 0;
  let sample!: () => FanCue | null;
  let finish!: () => void;
  const levels = control();
  const output = new TwinklyOutput('192.0.2.1', () => levels, async (_, read, signal) => {
    starts++;
    sample = read;
    await new Promise<void>(resolve => signal.addEventListener('abort', () => { finish = resolve; }));
  });
  assert.equal(output.status().phase, 'off');
  assert.ok(output.enable());
  assert.ok(output.enable());
  await Promise.resolve();
  assert.equal(starts, 1);
  assert.equal(sample(), null);
  assert.equal(output.status().phase, 'waiting');
  const session = new ProDjLinkSession();
  output.update(session.applyRaw({ type: 'beat', ms: Date.now(), version: 2,
    payload: { player: 1, beatWithinBar: 1, trackBeat: 37, tempo: 120 } }));
  assert.equal(sample()?.gain, 0.75);
  assert.equal(output.status().variant, 'smooth');
  levels.blackout = true;
  assert.equal(sample()?.gain, 0);
  assert.equal(output.status().phase, 'muted');
  levels.blackout = false;
  output.update(session.disconnect());
  assert.equal(sample(), null);
  const stopped = output.stop();
  assert.equal(output.status().phase, 'stopping');
  assert.equal(output.enable(), false);
  finish();
  await stopped;
  assert.equal(output.status().phase, 'off');
});

test('logs each transition once, distinguishes clients and waits for verified playlist', async () => {
  const lines: string[] = [];
  const output = new TwinklyOutput('192.0.2.1', control, async (_, __, signal, report) => {
    report.variant('classic');
    report.variant('smooth');
    report.variant('cascade');
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()));
    report.restored('playlist');
  }, { info: line => lines.push(line), warn: line => lines.push(line) });
  output.enable('192.0.2.2');
  output.enable('192.0.2.3');
  await Promise.resolve();
  const stopped = output.stop('::1');
  assert.equal(lines.length, 6);
  await stopped;
  assert.deepEqual(lines, [
    'Initialisiert · Aus', 'Aktiviert · Client 192.0.2.2', 'Beatsynchron · Classic',
    'Beatsynchron · Smooth', 'Beatsynchron · Cascade', 'Deaktivierung angefordert · Client ::1',
    'Deaktiviert · Playlist wiederhergestellt'
  ].map(text => '[Twinkly] 192.0.2.1 · ' + text));
});

test('stopping before first beat does not claim a playlist was restored', async () => {
  const lines: string[] = [];
  const output = new TwinklyOutput('192.0.2.1', control, async () => {},
    { info: line => lines.push(line), warn: line => lines.push(line) });
  output.enable();
  await output.stop();
  assert.equal(lines.at(-1), '[Twinkly] 192.0.2.1 · Deaktiviert');
});
