import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

interface Props {
  label: string;
  empty: boolean;
  emptyMessage: string;
  children: ComponentChildren;
  editor: ComponentChildren;
  onRender: () => void;
}

export default function RigFixtureList({ label, empty, emptyMessage, children, editor, onRender }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [list, setList] = useState<HTMLElement>();

  useLayoutEffect(() => {
    const template = document.getElementById('rig-fixture-list-template') as HTMLTemplateElement;
    // The shared Astro components render at build time. Clone their list for each rig group.
    const section = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    section.removeAttribute('id');
    host.current?.append(section);
    setList(section);
    return () => section.remove();
  }, []);

  useLayoutEffect(() => {
    if (!list) return;
    list.setAttribute('aria-label', label);
    list.querySelector('table')!.setAttribute('aria-label', label);
    list.querySelector<HTMLElement>('.list-view__table')!.hidden = empty;
    const emptyState = list.querySelector<HTMLElement>('[data-list-empty]')!;
    emptyState.hidden = !empty;
    emptyState.querySelector('strong')!.textContent = emptyMessage;
    onRender();
  }, [list, label, empty, emptyMessage, children, editor, onRender]);

  return <div ref={host} class="rig-fixture-list">
    {list && createPortal(children, list.querySelector('tbody')!)}
    {list && createPortal(editor, list.querySelector('[data-rig-fixture-editor]')!)}
  </div>;
}
