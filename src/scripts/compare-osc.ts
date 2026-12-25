import { compareHistory } from '../infrastructure/osc-comparison';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--json')) {
  console.error('npm run osc:compare -- [--json]');
  process.exitCode = 2;
} else try {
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
} catch {
  console.error('Offline-Vergleich fehlgeschlagen. Historie und Bibliothek prüfen.');
  process.exitCode = 1;
}
