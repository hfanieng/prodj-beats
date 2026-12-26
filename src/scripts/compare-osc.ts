import { compareHistory, inspectMatches } from '../infrastructure/osc-comparison';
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

const library = process.env.PRODJ_LIBRARY_PATH?.trim() || undefined;

function matches(json: boolean) {
  const rows = inspectMatches('.local', library);
  if (json) return console.log(JSON.stringify(rows, null, 2));
  const distinct = (grade: string) => new Set(rows.filter(r => r.grade === grade).map(r => r.selectedId)).size;
  console.log(`${rows.length} Historieneinträge · verschiedene Bibliotheks-IDs je Stufe · strict ${distinct('strict')} · supplemented ${distinct('supplemented')} · provisional ${distinct('provisional')}`);
  for (const r of rows) {
    console.log(`#${r.track} Deck ${r.deck} · ${r.origin} · ${r.match} → ${r.grade} · ${r.reasons.join(', ') || '–'}`);
    for (const c of r.candidates) console.log(`  ID ${c.id} · Δ Dauer ${c.durationDeltaMs ?? '–'} ms · Δ BPM ${c.bpmDelta ?? '–'}`,
      `· ${c.issues.join(', ') || '–'}${c.id === r.selectedId ? ' · ausgewählt' : ''}`);
  }
}

const args = process.argv.slice(2);
if (args.some(arg => !['--json', '--transitions', '--matches'].includes(arg)) ||
    (args.includes('--matches') && args.includes('--transitions'))) {
  console.error('npm run osc:compare -- [--transitions | --matches] [--json]');
  process.exitCode = 2;
} else try {
  if (args.includes('--transitions')) await transitions(args.includes('--json'));
  else if (args.includes('--matches')) matches(args.includes('--json'));
  else await compareTracks();
} catch {
  console.error('Offline-Vergleich fehlgeschlagen. Historie, Aufnahme und benötigte Eingabedateien prüfen.');
  process.exitCode = 1;
}

async function compareTracks() {
  const rows = await compareHistory('.local', library);
  if (args.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else {
    const done = rows.filter(r => r.status === 'analyzed');
    const checks = rows.flatMap(r => r.tempoCheck ? [r.tempoCheck] : []);
    console.log(`${rows.length} Wiedergaben, ${done.length} analysiert, davon ${done.filter(r => r.grade === 'supplemented').length} ergänzt, ${done.filter(r => r.grade === 'provisional').length} vorläufig`);
    console.log(`${checks.length} zusätzliche BPM-Prüfungen · ${checks.filter(c => c.passed).length} grid-verified · nur für diese Wiedergaben`);
    for (const r of rows) {
      console.log(`#${r.playback} Deck ${r.deck} · ${r.origin} · ${r.match} → ${r.grade} · ${r.reasons.join(', ') || '–'} · ${r.ending ?? '–'} · ${r.status}`);
      if (r.tempoCheck) {
        const c = r.tempoCheck;
        console.log(`  BPM-Kandidat ${c.id} · Δ ${c.bpmDelta} · djay × ${c.factor} · Δ normalisiert ${c.normalizedDelta} · ${c.reason}`);
        for (const g of c.checks) console.log('correctedP95Ms' in g
          ? `    ${g.ratio} · ${g.pairs} Paare · P95 roh/korrigiert ${g.rawP95Ms}/${g.correctedP95Ms} ms · Taktversatz ${g.barOffsetBeats ?? '–'} · ${g.status}`
          : `    ${g.status}`);
      }
      for (const p of r.passages ?? []) {
        const b = p.beats, f = p.phrases;
        const pairing = 'ratio' in b
          ? `${b.status} · djay/RB ${b.ratio} · ${b.pairs} Paare · erster Versatz ${b.firstOffsetMs} ms · gemeinsame Einsen ${b.pairedDownbeats}`
          : b.status;
        const test = 'correctedTest' in b ? b : undefined;
        const rolling = test?.rollingTest;
        console.log(`  ${p.startMs}–${p.endMs} ms · ${pairing}`,
          `· Drift ${test?.driftMsPerMinute ?? '–'} ms/min · P95 roh/fest/laufend ${test?.uncorrectedTest?.p95Ms ?? '–'} → ${test?.correctedTest?.p95Ms ?? '–'} → ${rolling?.p95Ms ?? '–'} ms`,
          `· Phrasenklasse ${f.sameCategoryPct ?? '–'} % · Lichtrolle ${f.sameRolePct ?? '–'} % auf ${f.comparableMs} ms`,
          `· Grenzabstand Median ${f.boundaryDistance?.medianMs ?? '–'} ms`);
        if (rolling) console.log(`  Laufend · Median ${rolling.medianMs} ms · Maximum ${rolling.maxMs} ms`,
          `· innerhalb ±40 ms ${rolling.within40Ms}/${rolling.count} · mindestens halbes Paarintervall ${rolling.halfIntervalExceeded}`);
      }
    }
  }
  if (rows.some(r => r.status === 'invalid-input')) process.exitCode = 1;
}
