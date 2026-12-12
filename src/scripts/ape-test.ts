import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { checkFront, runFrontTest, steps } from '../domain/ape-front-test';
import { parseApeFixture, type ApeFixture } from '../domain/ape-lights';
import { ApeBle } from '../infrastructure/ape-ble';

async function main() {
  const { values: { connect, live } } = parseArgs({ options: {
    connect: { type: 'string' }, live: { type: 'boolean' }
  } });
  console.log('Fronttruss · Gruppe 1 · links L1–L4, rechts R1–R4 · DMX 1–64');
  if (!connect && !live) {
    console.log('Offline-Vorschau · kein Bluetooth, keine Lichtausgabe');
    for (const step of steps) console.log('2 s · ' + step.label);
    console.log('15 s BLE-Messung mit Farbverlauf · maximal 8 % · Abschluss mit Nullwerten');
    return;
  }
  if (!connect || !/^APE-9-0-\d+$/.test(connect)) throw Error('Exakten CONNECT-Namen mit --connect angeben.');
  if (live) {
    if (!process.stdin.isTTY) throw Error('Live-Test erfordert ein interaktives Terminal.');
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await input.question(`${connect} · Nur acht Front-ApeCoins einschalten. Nach erfolgreicher Adressprüfung startet das Licht bis 8 %, danach Nullwerte. Zur Freigabe LICHT eingeben: `);
      if (answer !== 'LICHT') return;
    } finally { input.close(); }
  }

  const abort = new AbortController();
  const cancel = () => abort.abort(new Error('Test abgebrochen.'));
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  const { signal } = abort;
  try {
    const ble = new ApeBle();
    if (!(await ble.scan()).includes(connect)) throw Error('CONNECT nicht gefunden.');
    signal.throwIfAborted();
    const fixtures = new Map<number, ApeFixture>();
    let lost = false;
    const link = await ble.connect(connect, () => {
      lost = true;
      abort.abort(new Error('BLE-Verbindung verloren.'));
    }, data => {
      const fixture = parseApeFixture(data);
      if (fixture) fixtures.set(fixture.id, fixture);
    });
    try {
      console.log('Sammle Gerätemeldungen für 30 s …');
      await delay(30000, undefined, { signal });
      const { rows, ready } = checkFront([...fixtures.values()]);
      console.table(rows);
      if (!ready) throw Error('Fehlende, doppelte, zusätzliche oder unklare Meldung. Keine Lichtausgabe.');
      if (!live) return console.log('Adressprüfung erfolgreich. Keine Lichtausgabe.');
      const result = await runFrontTest(Number(connect.split('-').at(-1)), async bytes => {
        if (lost) throw Error('Verbindung verloren. Lichtzustand vor Ort prüfen.');
        await link.write(bytes);
      }, signal, console.log);
      signal.throwIfAborted();
      console.log(`BLE · ${result.frames} vollständige Frames in ${result.seconds.toFixed(2)} s · Ø ${result.average.toFixed(2)} Hz · Spitze ${result.peak.toFixed(2)} Hz`);
      console.log('Reihenfolge, Farben und sichtbare Reaktion separat bestätigen.');
    } finally { link.close(); }
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
