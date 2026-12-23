import { deckBpm } from '../domain/deck';
import type { SessionSnapshot } from '../application/session';
import { mediaSlotLabel } from '../domain/media-slot';

const labels = { playing: 'Playing', paused: 'Paused', cued: 'Cued', ended: 'Ended',
  stopped: 'Stopped', unknown: 'Status unknown' };

export function sessionLogger(write: (line: string) => void) {
  const previous = new Map<number, { track: string; status: string }>();
  let master: number | null = null;
  return (snapshot: SessionSnapshot) => {
    const event = snapshot.lastEvent;
    if (!event || !['track', 'position', 'beat', 'master', 'device'].includes(event.type)) return;
    const leader = snapshot.master?.payload.player ?? null;
    if (master !== null && leader === null) write('[Pro DJ Link] Kein Tempo-Master');
    master = leader;
    for (const deck of snapshot.decks) {
      const { player, track, playbackStatus } = deck;
      const before = previous.get(player);
      const prefix = `[Pro DJ Link] Player ${player} · `;
      if (!track) {
        if (previous.delete(player)) write(prefix + 'Track entladen');
        continue;
      }
      const { source, artist, title } = track;
      const owner = snapshot.decks.find(deck => deck.player === source.player)?.device;
      const slot = mediaSlotLabel(owner?.name, source.slot);
      const name = [artist, title].filter(Boolean).join(' – ').replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
      const line = `Track ${source.id} · ${slot} · ${title ? 'Metadaten empfangen · ' + name : 'Track erkannt'}`;
      const bpm = deckBpm(deck);
      const status = [labels[playbackStatus], player === leader && 'Master',
        bpm != null && `${bpm.toFixed(2)} BPM`].filter(Boolean).join(' · ');
      if (before?.track !== line) write(prefix + line);
      if (before?.status !== status && (playbackStatus !== 'unknown' || before?.status)) {
        write(prefix + `Track ${source.id} · ${status}`);
      }
      previous.set(player, { track: line, status });
    }
  };
}
