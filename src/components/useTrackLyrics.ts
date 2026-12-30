import { useEffect, useState } from 'preact/hooks';
import type { Track } from '../domain/deck';
import { lrcMatchStatusSchema, type LrcMatchStatus } from '../domain/lrc-match';

type TrackLyrics = LrcMatchStatus | { status: 'failed' };

export function useTrackLyrics(track: Track | null | undefined): TrackLyrics | { status: 'loading' } | undefined {
  const [match, setMatch] = useState<{ key: string; result: TrackLyrics }>();
  const player = track?.source.player;
  const trackId = track?.source.id;
  const key = track?.title?.trim() && (track.artist?.trim() || track.duration)
    ? JSON.stringify([player, trackId, track.title, track.artist, track.album, track.duration])
    : null;

  useEffect(() => {
    if (!key || player === undefined || trackId === undefined) return;
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3000)]);
    void fetch(`/api/lyrics/match?player=${player}&trackId=${trackId}`, { signal }).then(async response => {
      if (!response.ok) throw new Error('LRC match unavailable');
      const result = lrcMatchStatusSchema.parse(await response.json());
      if (!request.signal.aborted) setMatch({ key, result });
    }).catch(() => {
      if (!request.signal.aborted) setMatch({ key, result: { status: 'failed' } });
    });
    return () => request.abort();
  }, [key, player, trackId]);

  if (!key) return;
  return match?.key === key ? match.result : { status: 'loading' };
}
