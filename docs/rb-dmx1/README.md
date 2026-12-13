# Pioneer DJ RB-DMX1

Stand 13.12.2026 · [Issue #9](https://github.com/hfanieng/prodj-beats/issues/9)

## Status

Die USB-Entwicklung ruht. Issue #9 konzentriert sich auf Art-Net.
In der Standardkonfiguration zeigt **Connections → DMX-Ausgabe** den
RB-DMX1 als USB-Gerät an. Als Ausgabeziel bleibt er gesperrt. Die
CLI-Diagnose bleibt separat.

**USB-Empfang bestätigt, Gerätefreigabe offen.** Am RB-DMX1 wurde einmal
die Zwischenantwort `ResponseA` beobachtet. Eine vollständige Anmeldung
bis `AuthEnd` und die physische DMX-Ausgabe über USB sind ungeprüft.
Art-Net bleibt der physische Ausgabeweg.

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
Anmeldeanfrage und schließt das Gerät ohne Schreibvorgang. Die Empfangszeile
zeigt Uhrzeit und Größe der erkannten HID-Anfrage (64 Byte). Die Sendezeile
berücksichtigt nur vollständig über USB geschriebene DMX-Frames. Art-Net
und separate CLI-Versuche zählen hier nicht. Bei aktiver USB-Ausgabe entfällt
der Lesetest.

Auf dem Mac lieferte dasselbe Gerät zwei Einträge mit Usage 1 und 2 und
identischem Pfad. Der [HID-Zugriff](../../src/infrastructure/rb-dmx1-hid.ts)
verwendet Usage 1. In einem 1,5-s-Lesetest kamen 15 Anmeldeanfragen und
16 leere Reports an. Eine erfolgreiche Anmeldung ist damit noch nicht belegt.

Unter **Zielgerät** lässt sich USB neben einem Art-Net-Ziel vorauswählen.
Die Vorauswahl verändert den aktiven Ausgang nicht. Ohne
Autorisierungsanbieter bleibt das USB-Ziel ausgeblendet. Eine vorhandene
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

### Kennungsvergleich am RB-DMX1 am 13.12.2026

Beim Test am Mac war rekordbox beendet und die physische Ausgabe deaktiviert.
Der RB-DMX1 meldete sich mit `AuthReq` (0x11). Auf die erste Client-Nachricht
`ChallengeA` (0x12) beobachteten wir je nach Kennung folgende Reaktion.

| Herstellerfeld | Softwarefeld | Beobachtung am Gerät |
| --- | --- | --- |
| `solarcs` | `ProDJ Beats` | Erneutes `AuthReq`, mit und ohne Keepalive |
| `PioneerDJ` | `ProDJ Beats` | Erneutes `AuthReq` trotz Keepalive |
| `PioneerDJ` | `rekordbox` | Erste nichtleere Antwort war `ResponseA` (0x13). Test sofort beendet und HID-Verbindung geschlossen. |

Die dritte Kombination entspricht den festen Feldern der
[Swift-Referenz, Stand 1b7c8bc](https://github.com/brogrammerMW/pioneer-rb-dmx1-controller/blob/1b7c8bc301fa1174e18fa4519649e482cbb107ad/LightControl/Sources/LightControl/RBDMX1.swift#L23-L24).
Sie wurde einmalig außerhalb der regulären App getestet. Der Vergleich
spricht dafür, dass das Softwarefeld die Antwort beeinflusst. Welche
Felder oder Feldlängen die Firmware prüft, bleibt offen.

**Testgrenze.** Im letzten Versuch wurde nur der Nachrichtentyp erkannt.
Der Client hat keinen Nachweis (`ResponseE`) gesendet und keine
Abschlussbestätigung (`AuthEnd`) geprüft. In keinem Anmeldeversuch wurden
DMX-Timing, Lichtwerte oder ein Blackout an das Gerät gesendet.

### Diagnose mit der Softwarekennung ProDJ Beats

Die [CLI](../../scripts/check-rb-login.ts) unterstützt die ersten beiden
Kombinationen. Im Projektverzeichnis bei deaktivierter USB-Ausgabe und
beendetem rekordbox ausführen. Der erste Aufruf verwendet `solarcs`, der
zweite `PioneerDJ`.

```sh
node --import tsx scripts/check-rb-login.ts
node --import tsx scripts/check-rb-login.ts --pioneer-vendor
```

Der [Diagnosetest](../../src/infrastructure/rb-dmx1-login.ts) öffnet genau
ein Gerät exklusiv, wartet auf dessen Anfrage und sendet einmal die Kennung
mit einem Zufallswert. Vor der Kennung und danach alle 400 ms sendet er
einen leeren HID-Report als Keepalive. Er beobachtet die Antwort bis zu
einer Sekunde lang und schließt das Gerät. Auch bei einer Zwischenantwort
endet die Diagnose mit Exitcode 1, da sie keine Freigabe erteilen kann.
Der automatische Lesetest in Connections bleibt davon unabhängig.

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
