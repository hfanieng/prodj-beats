export default function MonitorNav({ view, query = '' }: { view: 'decks' | 'lighting' | 'dmx'; query?: string }) {
  return (
    <nav class="monitor-nav" aria-label="Monitor-Ansichten">
      <a href={`/${query}`} aria-current={view === 'decks' ? 'page' : undefined}>Decks</a>
      <a href={`/lighting/${query}`} aria-current={view === 'lighting' ? 'page' : undefined}>Lighting</a>
      <a href={`/dmx/${query}`} aria-current={view === 'dmx' ? 'page' : undefined}>DMX Control</a>
    </nav>
  );
}
