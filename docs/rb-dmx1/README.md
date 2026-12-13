# Pioneer DJ RB-DMX1

Stand 13.12.2026 · [Issue #9](https://github.com/hfanieng/prodj-beats/issues/9)

## Status

Unter **Connections → DMX-Ausgabe** zeigt ProDJ Beats an, wie viele RB-DMX1
am Mac erkannt wurden. Die Abfrage läuft nur mit geöffneter Connections-Ansicht
alle fünf Sekunden. Der Lesetest öffnet das Gerät kurz ohne Schreibzugriff. Art-Net bleibt der physische
Ausgabeweg. Die Erkennung sagt nichts darüber aus, ob eine andere App das
Interface belegt oder ob es bereits DMX-Daten annimmt.

Am Mac wurde ein USB-HID-Gerät mit folgenden Merkmalen beobachtet.

| Merkmal | Wert |
| --- | --- |
| Hersteller / Produkt | Pioneer DJ Corporation / RB-DMX1 |
| USB VID / PID | `0x2B73` / `0x0022` |
| HID Usage Page / Usage | `0xFFA0` / `1` |
| Maximale Größe eines Output-Reports | 64 Byte |

## USB-Verbindung und Ausgangswahl

Solange **Connections** geöffnet ist, prüft der Server alle fünf Sekunden
per `hidutil` den USB-Bestand. Bei genau einem RB-DMX1 und inaktiver USB-Ausgabe
öffnet er das Gerät automatisch für höchstens 1,2 Sekunden
Lesezeit über [node-hid](https://github.com/node-hid/node-hid) 3.4.0 im
nicht exklusiven Modus. Der Test ignoriert Leermeldungen, prüft die initiale
Anmeldeanfrage und schließt das Gerät ohne Schreibvorgang. Die Paketzeile
zeigt den Zeitpunkt der empfangenen HID-Anfrage. Bei aktiver USB-Ausgabe
entfällt der Lesetest. Dann zählt der letzte vollständig geschriebene DMX-Frame.

Auf dem Mac lieferte dasselbe Gerät zwei Einträge mit Usage 1 und 2 und
identischem Pfad. Der [HID-Zugriff](../../src/infrastructure/rb-dmx1-hid.ts)
verwendet Usage 1. In einem 1,5-s-Lesetest kamen 15 Anmeldeanfragen und
16 leere Reports an. Eine erfolgreiche Anmeldung ist damit noch nicht belegt.

Unter **Zielgerät** lässt sich USB neben einem Art-Net-Ziel vorauswählen.
Die Vorauswahl verändert den aktiven Ausgang nicht. Ohne angeschlossenen
Autorisierungsanbieter bleibt die USB-Freigabe gesperrt. Eine vorhandene
Art-Net-Verbindung kann über **DMX Control · Art-Net** deaktiviert werden.

Für einen Wechsel öffnet der Sender zuerst den neuen Ausgang. Scheitert
dessen Initialisierung, bleibt der bisherige aktiv. Erst bei Erfolg wartet
er den laufenden Frame ab und versucht vor dem Schließen des bisherigen
Ausgangs einen Blackout. Der lokale Art-Net-Monitor bleibt unabhängig davon.

## Anmeldung und Testgrenze

`protokolMonitor` kann eine lokale `RbAuthorization`-Implementierung erhalten.
Diese bekommt die eingehende Geräteanfrage, einen zeitlich begrenzten
HID-Kanal und ein Abbruchsignal. Nur nach bestätigter Anmeldung folgen
Timing und DMX-Frames. Der Browser kann keine Freigabe, Gerätepfade oder
HID-Daten vorgeben. Die Standardkonfiguration enthält keinen Anbieter.

Die [Tests](../../src/infrastructure/rb-dmx1-hid.test.ts) verwenden
synthetische Antworten im Speicher. Sie prüfen insbesondere die gesonderte
Report-ID von `node-hid` (65 Bytes am API-Aufruf für 64 Nutzbytes), das
Schließen bei Fehlern und die Reihenfolge der Schreibvorgänge.
### Hardwaretest mit eigener Kennung am 13.12.2026

Im Projektverzeichnis bei deaktivierter USB-Ausgabe und beendetem rekordbox:

```sh
node --import tsx scripts/check-rb-login.ts
```

Der [Diagnosetest](../../src/infrastructure/rb-dmx1-login.ts) öffnet genau
ein Gerät exklusiv, wartet auf dessen Anfrage und sendet einmal die Kennung
`solarcs` / `ProDJ Beats` mit einem Zufallswert. Er beobachtet eine Sekunde
lang die Antwort und schließt das Gerät ohne Timing, DMX oder Blackout.
Dieser erste Anmeldeschritt kann keine Freigabe erteilen. Der Test endet
ohne bestätigte Anmeldung mit Exitcode 1.

Am RB-DMX1 folgten weitere Anmeldeanfragen. Eine Antwort auf die Kennung
oder eine Bestätigung blieb aus. Die Ursache ist offen. Anschließend zeigte
Connections wieder aktualisierte HID-Zeitstempel. Der Test läuft ausschließlich
per CLI und ist vom automatischen Lesetest unabhängig.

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
- Einen für ProDJ Beats zugelassenen Anmeldeweg anbinden und die
  Gerätebestätigung sowie das Umschalten am realen Aufbau prüfen.
- Am DMX-Ausgang Kanalreihenfolge, Bildrate, Blackout, Trennen und
  Wiederanschließen mit dem NET-2 vergleichen.
