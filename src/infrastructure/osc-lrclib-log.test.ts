import assert from 'node:assert/strict';
import test from 'node:test';
import { DjayOscEventSource } from './djay-osc-source';
import { oscLrclibLog } from './osc-lrclib-log';

test('OSC load assigns only an unambiguous linked LRCLIB ID as metadata arrives', t => {
  const track = { title: 'Probe', artist: 'Test Duo', album: 'Album', duration: 180000 };
  const source = new DjayOscEventSource(null);
  const lines: string[] = [];
  t.after(source.subscribe(oscLrclibLog(identity => {
    if (!identity.album) return { status: 'ambiguous' };
    if (identity.album !== track.album) return { status: 'not-linked', trackId: 7, track };
    return { status: 'linked', id: 123, track };
  }, line => lines.push(line))));
  const send = (ms: number, fields: Record<string, string | number>) =>
    source.accept(Object.entries(fields).map(([field, value]) => ({
      address: `/djay/turntable1/${field}`, args: [value]
    })), ms);
  send(1, { 'song/loaded': 1, 'song/title': track.title, 'song/artist': track.artist });
  send(2, { 'song/duration': 180 });
  send(3, { 'song/album': track.album });
  send(4, { 'song/album': track.album, 'song/bpm': 120 });
  send(5, { 'playback/time': 1, 'playback/bar': 1, 'playback/beat': 2 });
  send(6, { 'song/album': 'Another edition' });
  assert.deepEqual(lines, [
    '[djay OSC] D1 · Probe · LRCLIB · Titel, Interpret oder Dauer fehlen',
    '[djay OSC] D1 · Probe · LRCLIB · Library-Zuordnung mehrdeutig',
    '[djay OSC] D1 · Probe · LRCLIB 123 · automatisch zugeordnet',
    '[djay OSC] D1 · Probe · LRCLIB · keine LRCLIB-ID hinterlegt',
  ]);
});

test('OSC load searches once when an unlinked Library edition is identified', async t => {
  const track = { title: 'Probe', artist: 'Test Duo', album: 'Album', duration: 180000 };
  const source = new DjayOscEventSource(null);
  const lines: string[] = [];
  let requests = 0;
  t.after(source.subscribe(oscLrclibLog(() => ({ status: 'not-linked', trackId: 7, track }), line => lines.push(line),
    async () => { requests++; return { status: 'matched', id: 123 }; })));
  const send = (ms: number, fields: Record<string, string | number>) =>
    source.accept(Object.entries(fields).map(([field, value]) => ({
      address: `/djay/turntable1/${field}`, args: [value]
    })), ms);
  send(1, { 'song/loaded': 1, 'song/title': track.title, 'song/artist': track.artist, 'song/duration': 180 });
  send(2, { 'song/album': track.album });
  await Promise.resolve();
  send(3, { 'song/bpm': 120, 'playback/time': 1, 'playback/bar': 1, 'playback/beat': 2 });
  assert.equal(requests, 1);
  assert.deepEqual(lines, [
    '[djay OSC] D1 · Probe · LRCLIB · Metadatensuche gestartet',
    '[djay OSC] D1 · Probe · LRCLIB 123 · automatisch zugeordnet und gespeichert',
  ]);
});
