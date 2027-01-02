import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { TrackEvent } from '../domain/events';
import type { LrcMatchStatus } from '../domain/lrc-match';
import { artworkTrackKey, artworkUpdates, type ArtworkUpdate } from './artwork-stream';

function track(player: number, id: number, title: string): TrackEvent {
  return { type: 'track', version: 2, ms: 1, payload: {
    player, source: { player, id, slot: 'software' }, title, duration: 100_000, cues: [],
  } };
}

test('Artwork prepares both decks before the handoff and ignores late lyrics from a replaced track', async () => {
  const updates: ArtworkUpdate[] = [];
  const lyrics = new Map<string, (result: LrcMatchStatus) => void>();
  const stream = artworkUpdates(update => updates.push(update), () => null,
    ({ title }) => new Promise(resolve => lyrics.set(title!, resolve)));
  const active = track(1, 1, 'Active track');
  const queued = track(2, 1, 'Queued track');
  stream.track(active);
  stream.track(queued);
  stream.track(queued);
  await Promise.resolve();
  assert.deepEqual(updates, [
    { player: 1, key: artworkTrackKey(active.payload), cover: null },
    { player: 2, key: artworkTrackKey(queued.payload), cover: null },
  ]);
  const replacement = track(1, 2, 'Replacement');
  stream.track(replacement);
  await Promise.resolve();
  for (const resolve of lyrics.values()) resolve({ status: 'not-found' });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual(updates.filter(update => update.lyrics).map(update => update.key), [
    artworkTrackKey(queued.payload), artworkTrackKey(replacement.payload),
  ]);
});
