// Offline lighting hypotheses. Matching roles do not imply identical musical sections.
const roles = {
  intro: 'intro', outro: 'outro',
  verse: 'body', groove: 'body', instrumental: 'body',
  bridge: 'bridge', postchorus: 'postchorus',
  prechorus: 'build', buildup: 'build', up: 'build',
  break: 'release', down: 'release',
  chorus: 'peak', drop: 'peak',
  trim: null, unknown: null
} as const;
type Kind = keyof typeof roles;
type Source = 'djay' | 'rekordbox';
export type Section = { ms: number; kind: string | null; leadMs?: number };
export type PhraseRange = { start: number; end: number; kind: string };

export function describePhrase(source: Source, raw: string | null | undefined) {
  const name = raw?.toLowerCase().replace(/[-_\s]+/g, '') ?? '';
  const token = name.replace(/^(verse|intro|chorus|outro)\d+[a-z]?$/, '$1');
  const kind: Kind = Object.hasOwn(roles, token) ? token as Kind : token === 'breakdown' ? 'break' : 'unknown';
  return { source, raw: raw ?? null, kind, role: roles[kind] };
}

const round = (n: number) => Math.round(n * 100) / 100;

// Cut at every source boundary, without snapping to a nearby beat or filling gaps
// across independently observed passages. All intervals are half-open.
export function phraseTimeline(p: { start: number; end: number; sections: Section[] },
  phrases: PhraseRange[], allowLibraryFallback: boolean) {
  const cuts = new Set([p.start, p.end]);
  for (const ms of [...p.sections.map(s => s.ms), ...phrases.flatMap(r => [r.start, r.end])]) {
    if (ms > p.start && ms < p.end) cuts.add(ms);
  }
  const times = [...cuts].sort((a, b) => a - b);
  let comparable = 0, sameKind = 0, sameRole = 0;
  const coverage = { djay: 0, rekordbox: 0, unknown: 0 };
  const timeline = times.slice(0, -1).map((start, i) => {
    const end = times[i + 1], duration = end - start;
    const current = p.sections.findLast(s => s.ms <= start);
    const range = phrases.find(r => r.start <= start && start < r.end);
    const djay = describePhrase('djay', current?.kind);
    const rekordbox = describePhrase('rekordbox', range?.kind);
    const relation = !djay.role || !rekordbox.role ? 'unscored'
      : djay.kind === rekordbox.kind ? 'same-kind' : djay.role === rekordbox.role ? 'same-role' : 'conflict';
    if (relation !== 'unscored') {
      comparable += duration;
      if (relation === 'same-kind') sameKind += duration;
      if (relation !== 'conflict') sameRole += duration;
    }
    // Explicit trim or an unfamiliar OSC label must not become a library cue.
    const selected = djay.role ? djay : !djay.raw && allowLibraryFallback && rekordbox.role ? rekordbox : null;
    coverage[selected?.source ?? 'unknown'] += duration;
    return { startMs: round(start), endMs: round(end), djay, rekordbox, relation,
      selectedSource: selected?.source ?? null, selectedRole: selected?.role ?? null,
      leadMs: current?.ms === start && current.leadMs != null ? round(current.leadMs) : null };
  });
  return { timeline, comparableMs: round(comparable),
    sameCategoryPct: comparable ? round(100 * sameKind / comparable) : null,
    sameRolePct: comparable ? round(100 * sameRole / comparable) : null,
    coverageMs: { djay: round(coverage.djay), rekordbox: round(coverage.rekordbox), unknown: round(coverage.unknown) } };
}
