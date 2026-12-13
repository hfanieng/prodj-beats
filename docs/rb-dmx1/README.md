# Pioneer DJ RB-DMX1

Stand 13.12.2026 · [Issue #9](https://github.com/hfanieng/prodj-beats/issues/9)

## Status

Unter **Connections → DMX-Ausgabe** zeigt ProDJ Beats an, wie viele RB-DMX1
am Mac erkannt wurden. Die Abfrage läuft nur mit geöffneter Connections-Ansicht
alle fünf Sekunden. Sie öffnet das Gerät nicht. Art-Net bleibt der physische
Ausgabeweg. Die Erkennung sagt nichts darüber aus, ob eine andere App das
Interface belegt oder ob es bereits DMX-Daten annimmt.

Am Mac wurde ein USB-HID-Gerät mit folgenden Merkmalen beobachtet.

| Merkmal | Wert |
| --- | --- |
| Hersteller / Produkt | Pioneer DJ Corporation / RB-DMX1 |
| USB VID / PID | `0x2B73` / `0x0022` |
| HID Usage Page / Usage | `0xFFA0` / `1` |
| Maximale Größe eines Output-Reports | 64 Byte |

## Datenweg und Trockenlauf

Der [TypeScript-Adapter](../../src/infrastructure/rb-dmx1.ts) implementiert
`MonitorSink` für eine bereits autorisierte HID-Sitzung. Er übernimmt die 512
Kanalbytes aus der gemeinsamen DMX-Berechnung. Ein Startcode von null steht
vor Kanal 1. Neun Reports mit je sechs Header- und 58 Nutzbytes tragen den
Frame. Die letzten neun Bytes sind null. Der Adapter serialisiert die Reports
innerhalb eines Frames und lehnt parallele Frames ab.

Die Felder für Timing und DMX-Fragmente basieren auf der inoffiziellen
[Protokollbeschreibung, Stand 1b7c8bc](https://github.com/brogrammerMW/pioneer-rb-dmx1-controller/blob/1b7c8bc301fa1174e18fa4519649e482cbb107ad/README.md#protocol).
Die Ausgabe auf dem Gerät ist noch ungeprüft.

Im Projektverzeichnis bei laufendem Dev-Server und wechselnden Lichtwerten:

```sh
npm run rb-dmx1:check
```

Der Befehl liest bis zu zehn Sekunden lang den bestehenden lokalen Sendestatus.
Er verwendet die aktive Art-Net-Ausgabe oder ersatzweise den Loopback-Monitor.
Aus 100 Statusmeldungen rekonstruiert er die zwölf gepatchten Spots,
übergibt sie an einen HID-Testempfänger im Speicher und vergleicht die
16-Bit-Werte nach dem Zusammensetzen. Ohne wechselnde Daten können zu wenige
Meldungen eintreffen. Der Test sendet nichts über USB und ändert kein Ziel.
Für die ungepatchten Kanäle verwendet er Nullen. Die automatisierten Tests
prüfen zusätzlich alle 512 Kanäle mit synthetischen Werten.

## Noch offen

- Nutzungsbedingungen und Geräteanmeldung mit AlphaTheta klären. Der
  öffentliche Bericht beschreibt eine Anmeldung mit der Identität von
  rekordbox. ProDJ Beats implementiert diese Anmeldung nicht.
- Autorisierte HID-Sitzung und explizite Zielauswahl in Connections ergänzen.
  Erst nach erfolgreichem Öffnen das bisherige Ziel mit einem Null-Frame ablösen.
- Am DMX-Ausgang Kanalreihenfolge, Bildrate, Blackout, Trennen und
  Wiederanschließen mit dem NET-2 vergleichen.
