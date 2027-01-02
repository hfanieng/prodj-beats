import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

interface Props {
  id: string;
  label: string;
  onContentReady: () => void;
  children: ComponentChildren;
}

export default function RigTrussDisclosure({ id, label, onContentReady, children }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [disclosure, setDisclosure] = useState<HTMLDetailsElement>();

  useLayoutEffect(() => {
    const template = document.getElementById('rig-truss-disclosure-template') as HTMLTemplateElement;
    // The shared Astro disclosure provides the markup and styles for each dynamic traverse.
    const element = template.content.firstElementChild!.cloneNode(true) as HTMLDetailsElement;
    const content = element.querySelector<HTMLElement>('[data-disclosure-content]')!;
    content.id = `rig-truss-content-${id}`;
    element.querySelector('summary')!.setAttribute('aria-controls', content.id);
    host.current?.append(element);
    setDisclosure(element);
    return () => element.remove();
  }, [id]);

  useLayoutEffect(() => {
    if (!disclosure) return;
    disclosure.querySelector('[data-disclosure-title]')!.textContent = label;
    onContentReady();
  }, [disclosure, label, onContentReady]);

  return <div ref={host} class="rigging-truss">
    {disclosure && createPortal(children, disclosure.querySelector('[data-disclosure-content]')!)}
  </div>;
}
