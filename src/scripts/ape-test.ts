import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { checkFront, fullSteps, intervals, runFrontTest, steps } from '../domain/ape-front-test';
import { parseApeFixture, type ApeFixture } from '../domain/ape-lights';
import { ApeBle } from '../infrastructure/ape-ble';

async function main() {
  const { values: { connect, live, compare, full } } = parseArgs({ options: {
    connect: { type: 'string' }, full: { type: 'boolean' }, compare: { type: 'boolean' }, live: { type: 'boolean' }
  } });
  if (full && compare) throw Error('--full und --compare getrennt verwenden.');
  console.log(full ? 'Fronttruss G1 und Backtruss G2 · ein Datenstrom an Gruppe 1 · DMX 1–96' : 'Fronttruss · Gruppe 1 · links L1–L4, rechts R1–R4 · DMX 1–64');
  if (!connect && !live) {
    console.log('Offline-Vorschau · kein Bluetooth, keine Lichtausgabe');
    if (compare) return console.log('3 × 15 s Rot ↔ Warmweiß · Bestätigung alle 1, 4, 8 Pakete · maximal 8 % · Nullwerte nach jeder Phase');
    for (const step of full ? fullSteps : steps) console.log('2 s · ' + step.label);
    console.log('15 s BLE-Messung mit Farbverlauf · maximal 8 % · Abschluss mit Nullwerten');
    return;
  }
  if (!connect || !/^APE-9-0-\d+$/.test(connect)) throw Error('Exakten CONNECT-Namen mit --connect angeben.');
  if (live) {
    if (!process.stdin.isTTY) throw Error('Live-Test erfordert ein interaktives Terminal.');
    const input = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await input.question(`${connect} · Acht Front-ApeCoins in Gruppe 1, Backtruss separat in Gruppe 2. Nach erfolgreicher Adressprüfung startet das Licht bis 8 %, danach Nullwerte. Zur Freigabe LICHT eingeben: `);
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
    let running = false;
    const link = await ble.connect(connect, () => {
      lost = true;
      abort.abort(new Error('BLE-Verbindung verloren.'));
    }, data => {
      const fixture = parseApeFixture(data);
      if (fixture) {
        fixtures.set(fixture.id, fixture);
        if (running && !checkFront([...fixtures.values()], full).ready) abort.abort(new Error('Patch geändert.'));
      }
    });
    try {
      console.log('34 Byte ohne Antwort möglich:', !!link.writeWithoutResponse);
      if ((full || compare) && !link.writeWithoutResponse) throw Error('Test auf dieser Verbindung nicht möglich.');
      console.log('Sammle Gerätemeldungen für 30 bis 60 s …');
      await delay(30000, undefined, { signal });
      for (let i = 0; i < 30 && !checkFront([...fixtures.values()], full).ready; i++) {
        await delay(1000, undefined, { signal });
      }
      const { rows, ready } = checkFront([...fixtures.values()], full);
      console.table(rows);
      if (!ready) throw Error('Fehlende, doppelte, zusätzliche oder unklare Meldung. Keine Lichtausgabe.');
      if (!live) return console.log('Adressprüfung erfolgreich. Keine Lichtausgabe.');
      running = true;
      const sender = Number(connect.split('-').at(-1));
      const confirmed = async (bytes: Uint8Array) => {
        if (lost) throw Error('Verbindung verloren. Lichtzustand vor Ort prüfen.');
        await link.write(bytes);
      };
      for (const interval of compare ? intervals : [1] as const) {
        if (compare) console.log('Bestätigung alle', interval, 'Pakete');
        const result = await runFrontTest(sender, confirmed, signal, console.log, undefined, full ? {
          full: true, unconfirmed: link.writeWithoutResponse!
        } : compare ? {
          interval, unconfirmed: link.writeWithoutResponse!, pause: ms => delay(ms, undefined, { signal })
        } : undefined);
        signal.throwIfAborted();
        console.log(`Sender · ${result.frames} Frames in ${result.seconds.toFixed(3)} s · Ø ${result.average.toFixed(2)} Hz · Spitze ${result.peak.toFixed(2)} Hz · ${full ? result.frames : result.frames * 4 / interval} bestätigte Pakete`);
        if (compare && interval !== 8) await delay(1500, undefined, { signal });
      }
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
}).finally(() => {
  // CoreBluetooth can keep the CLI alive after disconnect.
  setTimeout(() => process.exit(process.exitCode ?? 0), 1000).unref();
});
