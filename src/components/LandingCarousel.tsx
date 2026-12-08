import { useId, useState } from 'preact/hooks';
import type { TargetedKeyboardEvent } from 'preact';

interface LandingCard {
  title: string;
  description: string;
  artwork: string;
}

export default function LandingCarousel({ cards }: { cards: LandingCard[] }) {
  const [active, setActive] = useState(0);
  const id = useId();
  const last = cards.length - 1;
  const previous = (index: number) => index === 0 ? last : index - 1;
  const next = (index: number) => index === last ? 0 : index + 1;

  function navigate(event: TargetedKeyboardEvent<HTMLDivElement>) {
    let index: number;
    switch (event.key) {
      case 'ArrowLeft': index = previous(active); break;
      case 'ArrowRight': index = next(active); break;
      case 'Home': index = 0; break;
      case 'End': index = last; break;
      default: return;
    }
    event.preventDefault();
    setActive(index);
    event.currentTarget.querySelectorAll('button')[index]?.focus();
  }

  return <section class="landing-carousel" aria-label="Arbeitsansichten" aria-roledescription="Karussell">
    <div class="landing-carousel-stage" aria-live="polite">
      {cards.map(({ title, description, artwork }, index) => (
        <div key={title} class="landing-card" role="tabpanel" hidden={index !== active}
          id={`${id}-card-${index}`} aria-labelledby={`${id}-tab-${index}`} tabIndex={0}>
          <img class="landing-card-artwork" src={artwork} alt="" draggable={false} />
          <div class="landing-card-copy">
            <h2>{title}</h2>
            <p>{description}</p>
          </div>
        </div>
      ))}
    </div>
    <div class="landing-carousel-controls">
      <button type="button" class="landing-carousel-arrow" aria-label="Vorherige Karte" onClick={() => setActive(previous)}>
        <span aria-hidden="true">←</span>
      </button>
      <div class="landing-carousel-tabs" role="tablist" aria-label="Karte auswählen" onKeyDown={navigate}>
        {cards.map(({ title }, index) => (
          <button key={title} type="button" role="tab" id={`${id}-tab-${index}`}
            aria-controls={`${id}-card-${index}`} aria-selected={index === active}
            tabIndex={index === active ? 0 : -1} onClick={() => setActive(index)}>
            {title}
          </button>
        ))}
      </div>
      <button type="button" class="landing-carousel-arrow" aria-label="Nächste Karte" onClick={() => setActive(next)}>
        <span aria-hidden="true">→</span>
      </button>
    </div>
  </section>;
}
