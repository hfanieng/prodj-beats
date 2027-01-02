import { useRef, useState } from 'preact/hooks';

export function useDragReordering<T>(onMove: (id: string, target: T) => void) {
  const targets = useRef(new WeakMap<HTMLElement, T>());
  const pointer = useRef<{ id: string; pointerId: number; x: number; y: number; dragging: boolean }>();
  const ignoreClick = useRef(false);
  const [picked, setPicked] = useState<string>();
  const [over, setOver] = useState<string>();

  function cancel() {
    pointer.current = undefined;
    setPicked(undefined);
    setOver(undefined);
  }
  function dropElement(event: PointerEvent) {
    return document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-reorder-target]');
  }

  return {
    picked,
    showDropButtons: Boolean(picked && !pointer.current?.dragging),
    cancel,
    handle(id: string) {
      return {
        active: picked === id,
        onClick: (event: MouseEvent) => {
          if (event.detail > 0 && ignoreClick.current) return;
          if (picked === id) cancel();
          else setPicked(id);
        },
        onPointerDown: (event: PointerEvent) => {
          if (!event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLButtonElement)) return;
          ignoreClick.current = false;
          pointer.current = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        },
        onPointerMove: (event: PointerEvent) => {
          const start = pointer.current;
          if (!start || start.pointerId !== event.pointerId) return;
          if (!start.dragging && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
          start.dragging = true;
          setPicked(id);
          setOver(dropElement(event)?.dataset.reorderTarget);
        },
        onPointerUp: (event: PointerEvent) => {
          const start = pointer.current;
          if (!start || start.pointerId !== event.pointerId) return;
          pointer.current = undefined;
          if (!start.dragging && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
          ignoreClick.current = true;
          const element = dropElement(event);
          const target = element ? targets.current.get(element) : undefined;
          cancel();
          if (target !== undefined) onMove(id, target);
        },
        onPointerCancel: cancel,
        onLostPointerCapture: () => { if (pointer.current?.dragging) cancel(); }
      };
    },
    target(id: string, value: T, enabled: boolean) {
      return {
        ref: (element: HTMLElement | null) => {
          if (element && enabled) targets.current.set(element, value);
        },
        'data-reorder-target': enabled ? id : undefined,
        'data-drop-active': enabled && over === id ? '' : undefined
      };
    },
    move(target: T) {
      if (!picked) return;
      cancel();
      onMove(picked, target);
    }
  };
}

interface Props {
  id: string;
  label: string;
  disabled?: boolean;
  active: boolean;
  onClick: (event: MouseEvent) => void;
  onPointerDown: (event: PointerEvent) => void;
  onPointerMove: (event: PointerEvent) => void;
  onPointerUp: (event: PointerEvent) => void;
  onPointerCancel: () => void;
  onLostPointerCapture: () => void;
}

export default function DragHandle({ id, label, disabled, active, ...events }: Props) {
  return <button id={id} type="button" class="button button--secondary button--icon drag-handle"
    disabled={disabled} aria-label={label} title={label} aria-pressed={active} {...events}>
    <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
      {[4, 8, 12].map(y => <g key={y}><circle cx="6" cy={y} r="1.25" /><circle cx="10" cy={y} r="1.25" /></g>)}
    </svg>
  </button>;
}
