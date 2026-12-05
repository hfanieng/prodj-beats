import type { DeckState } from '../domain/deck';
import type { ObservedSongSection } from '../domain/lighting-output-status';

export default function DeckSongStructure({ deck, osc, observed, section }: {
  deck: DeckState; osc: boolean; observed?: ObservedSongSection[]; section?: string | null;
}) {
  const position = osc ? deck.positionMs : deck.beat?.trackBeat == null ? null : deck.beat.trackBeat - 1;
  const ranges = osc ? (observed ?? []).map(({ startMs, endMs, kind }) => ({ start: startMs, end: endMs, kind }))
    : (deck.structure?.phrases ?? []).map(({ startBeat, beats, kind }) => ({ start: startBeat - 1, end: startBeat - 1 + beats, kind }));
  const duration = osc ? deck.track?.duration : null;
  const extent = duration && duration > 0 ? duration : ranges.length ? Math.max(osc ? position ?? 0 : 0, ...ranges.map(range => range.end)) : 0;
  const percent = (point: number) => extent > 0 ? 100 * Math.max(0, Math.min(1, point / extent)) : 0;
  const activeSection = osc ? section : deck.beat?.phrase?.kind;
  const detail = osc ? duration ? 'Observed sections' : 'Observed range · track duration unknown' : 'rekordbox phrases';

  return (
    <figure class="deck-song-structure">
      <figcaption><strong>Song structure</strong><span>{detail}</span></figcaption>
      <div class="deck-song-structure__timeline" role="img"
        aria-label={`${activeSection ?? 'Current structure unknown'}${position === null || extent <= 0 ? '' : ` · ${Math.floor(percent(position))} % of displayed range`}`}>
        {ranges.map(range => {
          const width = percent(range.end) - percent(range.start);
          const active = position !== null && position >= range.start && position < range.end && range.kind === activeSection;
          return width > 0 && <span key={range.start} class="deck-song-structure__segment"
            data-family={sectionFamily(range.kind)} data-active={active ? 'true' : undefined}
            style={{ left: `${percent(range.start)}%`, width: `${width}%` }} title={range.kind} aria-hidden="true" />;
        })}
        {position !== null && extent > 0 && <span class="deck-song-structure__playhead"
          style={{ left: `${percent(position)}%` }} aria-hidden="true" />}
      </div>
    </figure>
  );
}

function sectionFamily(kind: string) {
  const label = kind.toLowerCase();
  if (label.includes('chorus') || label.includes('drop')) return 'accent';
  if (label.startsWith('verse') || label.startsWith('groove')) return 'groove';
  if (label.startsWith('intro') || label.startsWith('outro')) return 'edge';
  return 'other';
}
