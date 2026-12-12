import { useEffect, useState } from 'preact/hooks';
import '../styles/dmx-slider.css';

export default function DmxSlider({ id, label, shortLabel, context, level, mixed, disabled, change }: {
  id: string; label: string; shortLabel: string; context?: string; level?: number; mixed?: boolean; disabled?: boolean;
  change: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number>();
  useEffect(() => { if (disabled || (!mixed && level === draft)) setDraft(undefined); }, [disabled, draft, level, mixed]);
  const value = draft ?? level;
  const valueText = value === undefined ? '–' : mixed && draft === undefined ? 'Gemischt' : `${value} %`;
  return (
    <div class="dmx-slider">
      <label for={id} title={label}>
        <span aria-hidden="true">{shortLabel}</span>
        <span class="sr-only">{label}{context && ` · ${context}`}</span>
      </label>
      <div class="dmx-slider-track">
        <input id={id} type="range" min={0} max={100} value={value ?? 0}
          disabled={disabled} aria-orientation="vertical" aria-valuetext={valueText}
          onInput={event => {
            const next = event.currentTarget.valueAsNumber;
            setDraft(next);
            change(next);
          }}
          onBlur={() => setDraft(undefined)} />
      </div>
      <span class="dmx-slider-value" aria-hidden="true">{valueText}</span>
    </div>
  );
}
