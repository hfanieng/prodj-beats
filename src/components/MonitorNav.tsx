import { useEffect, useState } from 'preact/hooks';

export type MonitorView = 'sources' | 'decks' | 'lighting' | 'dmx';

export default function MonitorNav({ view }: { view: MonitorView }) {
  const [query, setQuery] = useState('');
  // Static pages share the same header. Carry source selection through navigation.
  useEffect(() => setQuery(window.location.search), []);
  return (
    <nav class="monitor-nav" aria-label="Monitor-Ansichten">
      <a class="monitor-nav-home" href="/" aria-current={view === 'sources' ? 'page' : undefined}>Quellen</a>
      <a href={`/decks/${query}`} aria-current={view === 'decks' ? 'page' : undefined}>Decks</a>
      <a href={`/lighting/${query}`} aria-current={view === 'lighting' ? 'page' : undefined}>Lighting</a>
      <a href={`/dmx/${query}`} aria-current={view === 'dmx' ? 'page' : undefined}>DMX Control</a>
    </nav>
  );
}
