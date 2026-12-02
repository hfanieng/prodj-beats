import { useLayoutEffect, useRef } from 'preact/hooks';
import { formatTime } from '../domain/playback-time';

const revolutionMs = 1800;

export default function DeckJogwheel({ positionMs, progress, playing }: {
  positionMs: number | null; progress: number | null; playing: boolean;
}) {
  const rotor = useRef<HTMLSpanElement>(null);
  const previous = useRef<number | null>(null);

  useLayoutEffect(() => {
    const marker = rotor.current;
    if (!marker) return;
    const advance = positionMs !== null && previous.current !== null ? positionMs - previous.current : 0;
    // Interpolate normal samples and snap to a new position after a seek.
    marker.style.transitionDuration = playing && advance > 0 && advance < 1200 ? `${Math.min(500, advance)}ms` : '0ms';
    marker.style.transform = `rotate(${(positionMs ?? 0) * 360 / revolutionMs}deg)`;
    previous.current = positionMs;
  }, [positionMs, playing]);

  const time = formatTime(positionMs);
  const progressPercent = progress === null ? null : Math.floor(progress * 100);
  const positionLabel = positionMs === null ? 'Position unbekannt' : `Position ${time}`;

  return (
    <div class="deck-jogwheel" role="img" aria-label={`Jogwheel · ${positionLabel}${progressPercent === null ? '' : ` · ${progressPercent} % abgespielt`}`}
      style={{ '--jog-progress': `${(progress ?? 0) * 100}%` }}>
      <div class="deck-jogwheel__platter" aria-hidden="true">
        <span ref={rotor} class="deck-jogwheel__rotor" hidden={positionMs === null} />
        <span class="deck-jogwheel__time">{positionMs === null ? '–' : time}</span>
      </div>
    </div>
  );
}
