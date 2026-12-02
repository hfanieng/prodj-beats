export function liveInputConfig(env: Record<string, string | undefined>) {
  const source = env.PUBLIC_PRODJ_LIVE_SOURCE?.trim() || 'prodj-link';
  if (source !== 'prodj-link' && source !== 'djay-osc') {
    throw new Error('PUBLIC_PRODJ_LIVE_SOURCE must be prodj-link or djay-osc');
  }
  const value = env.PUBLIC_PRODJ_DJAY_LEAD_DECK?.trim();
  if (source === 'djay-osc' && (!value || !/^[1-4]$/.test(value))) {
    throw new Error('Set PUBLIC_PRODJ_DJAY_LEAD_DECK to a djay deck from 1 to 4');
  }
  return { source, leader: source === 'djay-osc' ? Number(value) : null };
}
