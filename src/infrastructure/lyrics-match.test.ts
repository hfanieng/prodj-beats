import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DjayOscEventSource } from './djay-osc-source';
import { readLocalLrc } from './local-lrc';
import { handleLyricsMatch, resolveLocalLyrics } from './lyrics-match';

function loadTrack(source: DjayOscEventSource, title: string, ms: number) {
  const fields = {
    'playback/time': 0, 'playback/playing': 0, 'song/loaded': 1,
    'song/title': title, 'song/artist': 'Test Duo', 'song/duration': 180
  };
  source.accept(Object.entries(fields).map(([field, value]) => ({
    address: `/djay/turntable1/${field}`, args: [value]
  })), ms);
}

test('the endpoint returns timed lines for the identified OSC track without file paths or metadata', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'prodj-lrc-match-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000);
  writeFileSync(join(directory, 'fixture.lrc'), '[ti:Probe]\n[ar:Test Duo]\n[length:03:00]\n[00:02.500]Testsignal');
  const headers: Record<string, string> = {};
  const response = {
    setHeader(name: string, value: string) { headers[name] = value; },
    writeHead(status: number) { assert.equal(status, 200); return this; },
    end(body: string) { assert.deepEqual(JSON.parse(body), { status: 'matched', lines: [{ timeMs: 2500, text: 'Testsignal' }] }); }
  };
  await handleLyricsMatch({ method: 'GET', url: '/?player=1&trackId=1' } as IncomingMessage,
    response as unknown as ServerResponse, source, () => readLocalLrc({ PRODJ_LRC_DIR: directory }));
  assert.equal(headers['Cache-Control'], 'no-store');
});

test('a replaced OSC track cannot inherit an in-flight match for the previous track', async () => {
  const source = new DjayOscEventSource(null);
  loadTrack(source, 'Probe', 1000);
  assert.equal(source.trackFor(1, 1)?.title, 'Probe');
  const result = await resolveLocalLyrics(() => source.trackFor(1, 1), async () => {
    source.accept([{ address: '/djay/turntable1/song/loaded', args: [0] }], 1990);
    loadTrack(source, 'Anderer Track', 2000);
    return { status: 'ready', files: [] };
  });
  assert.deepEqual(result, { status: 'waiting' });
  assert.equal(source.trackFor(1, 1), undefined);
  assert.equal(source.trackFor(1, 2)?.title, 'Anderer Track');
});
