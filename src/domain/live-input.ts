export const liveSources = ['prodj-link', 'djay-osc'] as const;
export type LiveSource = typeof liveSources[number];
export type ViewSource = LiveSource | 'replay';
export const workspaceSourceParams = { decks: 'decksSource', lighting: 'lightingSource' } as const;
export type SourceWorkspace = keyof typeof workspaceSourceParams;
export const sourceNames = { 'prodj-link': 'Pro DJ Link', 'djay-osc': 'djay Pro OSC', replay: 'Replay' };

export function viewSource(search: string, fallback: LiveSource): ViewSource {
  const source = new URLSearchParams(search).get('source');
  return source === 'prodj-link' || source === 'djay-osc' || source === 'replay' ? source : fallback;
}

export function workspaceSource(search: string, view: SourceWorkspace, fallback: LiveSource): ViewSource | null {
  const source = new URLSearchParams(search).get(workspaceSourceParams[view]);
  if (source === 'off') return null;
  return source === 'prodj-link' || source === 'djay-osc' || source === 'replay' ? source : viewSource(search, fallback);
}

export function viewUrl(view: 'decks' | 'lighting' | 'connections', source: ViewSource) {
  return `/${view}/?source=${source}`;
}

export function liveInputConfig(env: Record<string, string | undefined>): { source: LiveSource; leader: number | null } {
  const source = env.PUBLIC_PRODJ_LIVE_SOURCE?.trim() || 'prodj-link';
  if (source !== 'prodj-link' && source !== 'djay-osc') {
    throw new Error('PUBLIC_PRODJ_LIVE_SOURCE must be prodj-link or djay-osc');
  }
  const value = env.PUBLIC_PRODJ_DJAY_LEAD_DECK?.trim();
  if (source === 'djay-osc' && (!value || !/^[1-4]$/.test(value))) {
    throw new Error('Set PUBLIC_PRODJ_DJAY_LEAD_DECK to a djay deck from 1 to 4');
  }
  return { source, leader: value && /^[1-4]$/.test(value) ? Number(value) : null };
}
