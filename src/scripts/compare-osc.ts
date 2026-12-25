import { compareHistory } from '../infrastructure/osc-comparison';
import { compareTransitions } from '../infrastructure/osc-transitions';

async function transitions(json: boolean) {
  const sessions = await compareTransitions('.local');
  if (json) return console.log(JSON.stringify(sessions, null, 2));
  const all = sessions.flatMap(s => s.transitions);
  const closed = all.filter(t => t.end === 'closed');
  console.log(`${closed.length} abgeschlossene Übergänge, davon ${closed.filter(t => t.quality === 'continuous').length} durchgängige Crossfades`);
  for (const s of sessions) {
    for (const t of s.transitions) {
      console.log(`Sitzung ${s.session} · Deck ${t.from} → ${t.to} · ${t.end} · ${t.quality}`,
        t.inferredOutgoingPlayback ? '· Wiedergabe aus Position abgeleitet' : '');
      console.log(`  Überlappung ${t.overlapMs ?? '–'} ms · Fader 10–90 % ${t.coreFadeMs ?? '–'} ms · ${t.samples} Werte`);
      const mid = t.marks.find(m => m.progress === 0.5);
      if (mid) console.log(`  Mitte nach ${mid.afterMs} ms · Beat ${mid.from.beat ?? '–'} → ${mid.to.beat ?? '–'}`,
        `· Δ Phase ${t.midpointPhaseDeltaBeats ?? '–'} Beats · ${mid.from.section ?? '–'} → ${mid.to.section ?? '–'}`);
    }
    for (const g of s.gaps) console.log(`Sitzung ${s.session} · Deck ${g.from} → ${g.to} · Pause ${g.gapMs} ms`);
  }
}

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--json' && arg !== '--transitions')) {
  console.error('npm run osc:compare -- [--transitions] [--json]');
  process.exitCode = 2;
} else try {
  if (args.includes('--transitions')) await transitions(args.includes('--json'));
  else await compareTracks();
} catch {
  console.error('Offline-Vergleich fehlgeschlagen. Historie, Aufnahme und benötigte Eingabedateien prüfen.');
  process.exitCode = 1;
}

async function compareTracks() {
  const rows = await compareHistory('.local', process.env.PRODJ_LIBRARY_PATH?.trim() || undefined);
  if (args.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else {
    console.log(`${rows.length} Wiedergaben, ${rows.filter(r => r.status === 'analyzed').length} analysiert`);
    for (const r of rows) {
      console.log(`#${r.playback} Deck ${r.deck} · ${r.origin} · ${r.match} · ${r.ending ?? '–'} · ${r.status}`);
      for (const p of r.passages ?? []) {
        const b = p.beats, f = p.phrases;
        const pairing = 'ratio' in b
          ? `${b.status} · djay/RB ${b.ratio} · ${b.pairs} Paare · erster Versatz ${b.firstOffsetMs} ms · gemeinsame Einsen ${b.pairedDownbeats}`
          : b.status;
        const test = 'correctedTest' in b ? b : undefined;
        console.log(`  ${p.startMs}–${p.endMs} ms · ${pairing}`,
          `· Drift ${test?.driftMsPerMinute ?? '–'} ms/min · Test P95 ${test?.uncorrectedTest?.p95Ms ?? '–'} → ${test?.correctedTest?.p95Ms ?? '–'} ms`,
          `· Phrasenklasse ${f.sameCategoryPct ?? '–'} % · Grenzabstand Median ${f.boundaryDistance?.medianMs ?? '–'} ms`);
      }
    }
  }
  if (rows.some(r => r.status === 'invalid-input')) process.exitCode = 1;
}
