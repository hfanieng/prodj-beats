# Ape Labs CONNECT über Bluetooth Low Energy

**Stand 12. Dezember 2026 · [Issue #8](https://github.com/hfanieng/prodj-beats/issues/8) · Proof of Concept abgeschlossen.**
Diese Spezifikation beschreibt den in ProDJ Beats implementierten und am
Aufbau untersuchten Teil des Protokolls (Commit `c9f9157`). Unbekannte
Felder und unbestätigte Deutungen sind ausdrücklich gekennzeichnet.

**Praktischer Nutzen:** In [Ape Lights](http://localhost:4325/apelights/)
lässt sich der Patch vor der Show ohne Lichtausgabe kontrollieren. Alle
zwölf ApeCoins wurden mit ID, Gruppe und DMX-Startadresse gemeldet.
Die Liste zeigt kürzlich empfangene Meldungen. Bei L4 fehlte zeitweise
selbst innerhalb von 60 s eine Meldung. Das allein belegt keinen Ausfall.

| Funktion | Ergebnis am Aufbau |
| --- | --- |
| CONNECT suchen, verbinden, UART-Benachrichtigungen empfangen | Mit macOS und CONNECT 3.8.4 bestätigt |
| Identifikation per Geräte-ID | Einzelnes Blinken sichtbar |
| Gruppensteuerung | Standlicht und direkte Regleränderungen sichtbar. Vier Gruppenmasken implementiert |
| Individuelle RGBW-Werte per UID | Kein bestätigter Befehl |
| DMX über BLE in einer Gruppe | Zwei ApeCoins an 1 und 9 tauschten Rot und Warmweiß. Acht Frontspots zeigten einen flüssigeren Verlauf mit Bestätigung am Frameende |
| Zwölf Spots in zwei Gruppen | Alle Adressen erkannt. Beim 96-Kanal-Lauf wurden Abweichungen beobachtet. Zuverlässige gruppenübergreifende Ausgabe bleibt offen |

## Signalweg und Betriebsarten

```mermaid
flowchart LR
    UI["Ape Lights im Browser"] -->|HTTP-Befehle| Mac["ProDJ Beats · Node.js auf macOS"]
    Mac -->|SSE-Status| UI
    Mac <-->|BLE · Nordic UART| C["CONNECT · App-Modus"]
    C <-->|Ape Labs Funk| A["ApeCoins"]
```

Der Mac stellt die BLE-Verbindung her. Die ApeCoins werden über den CONNECT
erreicht. Im App-Modus die Hersteller-App trennen und für die Versuche
schließen. Getestet wurde ohne aktives Pairing-Netz. CLI und Webansicht
dürfen den CONNECT nicht gleichzeitig belegen. Ein Firmware-Update oder
eine Umgruppierung gehört nicht zum Verbindungsaufbau.

Im [DMX-Sendermodus](../../dmx/README.md) läuft das Signal vom NET-2 über
DMX IN zum CONNECT. Der App-Zugriff ist dann gesperrt. Eine fehlende
BLE-Verbindung erlaubt keinen Rückschluss auf die Betriebsart. Der
[DMX-Gegencheck mit L1 und B1](../../dmx/README.md#gegencheck-mit-l1-und-b1)
ist ein eigener Versuch.

## Geräteübersicht ohne Licht

1. Im laufenden Dev-Server [Connections](http://localhost:4325/connections/)
   öffnen. Die CONNECT-Karte liest bestehende Verbindungen über
   `system_profiler SPBluetoothDataType -json` nur bei aktivem
   `view=connections`-Abonnement aus. Intervall 5 s nach Abschluss,
   Timeout 4 s. Mögliche Zustände sind Geräteliste, Bluetooth aus,
   Status nicht verfügbar oder noch keine Abfrage.
2. In Ape Lights **Geräte suchen**, den passenden CONNECT wählen und
   **Verbinden**. **Lichtausgabe freigeben** ausgeschaltet lassen.
   Die Liste aktualisiert sich ohne Blinken und ohne DMX-Start.
3. Meldungen nach ID zusammenführen, nach Startadresse und dann ID
   sortieren. Unbekannte Adressen stehen zuletzt. Nach 35 s ohne neue
   Meldung entfernt die Webansicht das Gerät bei der nächsten Bereinigung.
   Trennen löscht die Liste. Bei Lücken erneut beobachten und die
   gemeldete Gruppe prüfen, bevor eine Adresse geändert wird.

| Traverse | Position | Gruppe im Test | Spots | DMX-Startadressen | Kanäle |
| --- | --- | ---: | --- | --- | --- |
| Fronttruss | Links | 1 | L1–L4 | 1, 9, 17, 25 | 1–32 |
| Fronttruss | Rechts | 1 | R1–R4 | 33, 41, 49, 57 | 33–64 |
| Backtruss | Mitte | 2 | B1–B4 | 65, 73, 81, 89 | 65–96 |

Die Position folgt aus dem [Projektpatch](../../../../src/domain/lighting-patch.ts).
Eine Geräte-ID identifiziert die Leuchte. Die gemeldete Adresse alleine
beweist weder ihren Montageort noch die sichtbare Reaktion.

## BLE-Transport

| Parameter | Implementierter Wert |
| --- | --- |
| Host | macOS, CoreBluetooth über `@stoprocent/noble` 2.8.0, TypeScript |
| Scan | Bluetooth-Bereitschaft bis 4 s, Scan 4,5 s ohne Servicefilter, keine Duplikate, Namen `^APE-9-0-\d+$` |
| Zeitlimit | Je 8 s für Scan-Start und -Stopp, Verbindung, Service-Erkennung, Abonnement und einzelne Schreibvorgänge |
| Nordic UART Service | `6e400001-b5a3-f393-e0a9-e50e24dcca9e` |
| Mac → CONNECT | `6e400002-b5a3-f393-e0a9-e50e24dcca9e`, Write und Write Without Response |
| CONNECT → Mac | `6e400003-b5a3-f393-e0a9-e50e24dcca9e`, Notify, vor der Nutzung abonnieren |
| Unbestätigtes Schreiben | Nur bei angebotener Eigenschaft und mindestens 34 Byte maximaler Nutzlast. Am Testgerät 34 Byte. Dieser macOS-Treiberwert ist keine Messung der gesamten ATT-MTU |
| Paketgrenzen | Ein Befehl pro GATT-Schreibvorgang, keine Verkettung. Bei Fehler Verbindung und Freigabe prüfen |

Der Adapter setzt weder ein BLE-Verbindungsintervall noch eine feste
Funkdatenrate. Der lokale Callback für unbestätigte Writes meldet die
Übergabe an CoreBluetooth. Auch eine BLE-Antwort auf einen Write bestätigt
keine Übertragung vom CONNECT bis zur Lampe.

## Empfangene Gerätemeldungen

Alle Bytepositionen zählen ab null. Bytewerte in Codeformat sind hexadezimal.
In den folgenden Tabellen beziehen sich die Offsets auf das gesamte
BLE-Paket. Mehrbytezahlen sind nur dort Little Endian, wo angegeben.

| Offset | Bedeutung und Prüfregel |
| --- | --- |
| 0 | `52` oder `53`, Mindestlänge 7 Byte. Andere Meldungen werden für die Geräteliste ignoriert |
| 1 | `A0` ApeCoin, `30` LightCan, `90` CONNECT selbst wird übersprungen. Andere Typen bleiben als Typcode erhalten |
| 2–4 | UID als vorzeichenlose 24-Bit-Zahl, Little Endian |
| 6 | Nur für LightCan als Akku 0–100 ausgewertet, sonst unbekannt |
| 10 | `00` bis `03` entsprechen Gruppe 1 bis 4. Fehlend oder außerhalb dieses Bereichs ergibt unbekannt |
| 16–18 | Nur bei genau 20 Byte und `53 A0`. Offset 16 muss `06` sein, Offset 18 muss `00` oder `02` sein. Dann ist die Startadresse Byte 17 plus eins |
| Übrige Felder | Im aktuellen Decoder nicht ausgewertet |

Die Adressregel bildet 1–256 ab. Höhere Adressbits, andere Modi und
abweichende Meldungslängen sind ungeklärt. Bei Offset 16 gleich `02`
bleibt die Adresse unbekannt. Ein beobachtetes `54` an Offset 17
rechtfertigt dann keine Zuordnung zu DMX 85.

Synthetisches Beispiel für UID 1193046 (`123456` hex), Gruppe 2, DMX 65

```text
53 A0 56 34 12 00 00 00 00 00 01 00 00 00 00 00 06 40 00 00
```

## Senden an Gruppen und einzelne IDs

Die Gruppen 1, 2, 3 und 4 entsprechen den Masken `01`, `02`, `04` und
`08`. Die UI wählt jeweils eine Gruppe. Der Wechsel der Zielgruppe allein
sendet keinen Befehl und ändert weder die Gerätegruppe noch die
Startkonfiguration des CONNECT.

| Aktion | Folge von Bytes | Parameter |
| --- | --- | --- |
| Identifikation | `48 64 lo mid hi` | UID 0–16777215, Little Endian. Nur für eine aktuell gemeldete ID |
| Strobo aus | `44 44 M 05 00 00` | M ist die Gruppenmaske |
| Musikmodus aus | `44 44 M 03 00 00` | Nur diese Aus-Sequenz ist implementiert |
| Geschwindigkeit null | `44 44 M 02 00` | Initialisierung |
| Dimmer | `44 44 M 01 D` | D als ganzzahliger Prozentwert 0–100, Blackout gleich 0 |
| Farbe | `44 44 M 04 1E R G B W` | Vier Bytes 0–255, W ist Warmweiß. `1E` bleibt konstant |

Die erste Regleränderung nach Freigabe, Gruppenwechsel oder Gruppen-Blackout
sendet die fünf Gruppenbefehle in Tabellenreihenfolge. Abstand der
Schreibstarts mindestens 200 ms, damit mindestens 0,8 s zwischen erstem
und letztem Start. Danach sendet die UI Änderungen von Dimmer und Farbe
getrennt und bündelt Zwischenstände. Die Regler starten bei
`[25, 0, 0, 0, 10]` Prozent. Die Farbbytes entstehen mit
`round(Prozent × 255 / 100)`. Beispiel für Rot an Gruppe 2 bei vollem
Rotkanal ist `44 44 02 04 1E FF 00 00 00`. Der Dimmer bleibt separat.

Der Name `UidReceiver` in App 2.8.3 belegt keine UID-Farbsteuerung.
Die [Analyse der Funkformate](../README.md#einzeladressierung-per-uid)
unterscheidet Identifikation und Konfiguration über `msr` von
Gruppenlicht über `apS`. Die Einzelsteuerung im Versuch nutzt DMX-Adressen.

## DMX-Daten über BLE im App-Modus

Ein Frame besteht aus einer Ankündigung und `ceil(N / 24)` Datenpaketen
für N Kanäle ab DMX 1. Der Encoder akzeptiert 1–512 Kanäle. Untersucht
wurden 16, 64 und 96. Jedes Paket enthält zwei BLE-Präfixbytes und
32 Funkbytes. Ungenutzte Plätze werden mit null gefüllt. Alle Pakete
eines Frames verwenden dieselbe Sequenznummer, die modulo 256 weiterläuft.

| Offset | Ankündigung | Datenfragment |
| --- | --- | --- |
| 0–1 | `59 03` | `59 05` |
| 2–4 | `61 70 77` (ASCII `apw`) | `44 91 01` |
| 5 | `91` | Sequenz |
| 6–8 | CONNECT-Sender-ID 1–16777215, Little Endian, aus dem dezimalen Namenssuffix | Header Little Endian an 6–7, DMX-Startcode `00` an 8 |
| 9–12 | `58 01 05`, dann Sequenz. Getestet mit Gruppe 1 und Funkkanal 5 | Ab Offset 9 bis zu 24 DMX-Bytes |
| 13–14 | Kanalzahl N, Little Endian | Fortsetzung der Daten |
| 15–32 | Null | Fortsetzung der Daten und ggf. Nullfüllung |
| 33 | `(0x60 + Summe Byte 2…32) & 0xFF` | `(0x5F + Summe Byte 2…32) & 0xFF` |

Der Header enthält den nullbasierten Kanaloffset in Bit 0–8, die Anzahl
gültiger Bytes in Bit 9–13 und das Abschlussbit in Bit 15. Bit 14 bleibt
null. Der Encoder verwendet unkomprimierte Daten. Die festen Bytes sind
die getestete Belegung. Ein Austausch gegen Gruppenmasken der
Standlichtbefehle ist nicht verifiziert.

| N | Header in Sendereihenfolge | Writes je Frame |
| ---: | --- | ---: |
| 16 | `00 A0` | 2 |
| 64 | `00 30`, `18 30`, `30 A0` | 4 |
| 96 | `00 30`, `18 30`, `30 30`, `48 B0` | 5 |

Jeder Spot belegt acht Bytes. Die BLE-Reihenfolge ist Rot, Grün, Blau,
Warmweiß, jeweils Grobwert vor Feinwert. Je Farbe gilt
`round(65535 × Farbprozent × Dimmerprozent / 10000)`.
Der Dimmer wird eingerechnet. Art-Net und BLE verwenden dasselbe
[ApeCoin-Profil](../../dmx/README.md). Der frühere Tausch der Grün- und
Blauwerte im BLE-Adapter entfällt. Die BLE-Kanalfolge bleibt gleich.

Synthetischer 16-Kanal-Frame für Sender `123456` hex, Sequenz 1,
DMX 1 rot und DMX 9 warmweiß mit je 8 % (`14 7B`)

```text
59 03 61 70 77 91 56 34 12 58 01 05 01 10 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00 44
59 05 44 91 01 01 00 A0 00 14 7B 00 00 00 00 00 00 00 00 00 00 00 00 14 7B 00 00 00 00 00 00 00 00 F4
```

Die Webausgabe wiederholt den letzten vollständigen Stand ohne Zusatzpause.
Änderungen werden erst zum nächsten Frame übernommen. Bei ausreichender
Nutzlast wartet der Sender nur beim letzten Paket auf eine Antwort.
Für reine Nullframes oder fehlende Unterstützung bestätigt der CONNECT
jedes Paket einzeln. Gruppenbefehle und Blinken sind während des Streams
gesperrt. Start sendet Nullwerte, die Regler zeigen RGBW 0 % und Dimmer
10 %. Blackout setzt alle Dimmer auf null. **Stoppen oder Trennen sendet
keinen zusätzlichen Blackout.** Bei Verbindungsverlust kann Licht stehen bleiben.

## Lokale Schnittstelle von Ape Lights

`GET /api/apelights/events` liefert per Server-Sent Events eine
Sitzungs-UUID und Statusänderungen. `POST /api/apelights` erwartet JSON
mit `session` und `action`. Die UI nutzt dieselbe Herkunft, maximal
1024 Byte pro Anfrage und ein Zeitlimit von 35 s. Jeder Tab hat eine
eigene Sitzung. Der verbindende Tab besitzt die Steuerung. Andere Tabs
sehen den Status mit gesperrter Freigabe. Beim Schließen der steuernden
Sitzung, bei BLE-Verlust oder beim Trennen erlischt die Freigabe.

| `action.type` | Weitere Felder und Voraussetzungen |
| --- | --- |
| `scan` | Ohne aktive Verbindung suchen |
| `connect` | `name` aus dem letzten Scan |
| `disconnect` | Verbindung schließen |
| `enable` | `enabled` als Boolean. Freigabe alleine sendet keine Lichtwerte. Entzug beendet den Stream |
| `identify` | `id` als ganzzahlige 24-Bit-UID |
| `static` | `group` 1–4, `values` als vier RGBW-Bytes und `percent` 0–100 |
| `send` | `frame` mit `group` und entweder `type: "rgbw"` und `values` oder `type: "dimmer"` und `percent` |
| `dmxStart` | Bei aktiver Freigabe den kontinuierlichen 96-Kanal-Strom starten |
| `dmxLevels` | Nur bei aktivem Stream. `levels` enthält genau zwölf Arrays in Patchreihenfolge mit je fünf ganzen Prozentwerten 0–100 für R, G, B, W, Dimmer |
| `dmxStop` | Aktiven Stream beenden |

Die Lichtaktionen erfordern eine aktive Verbindung und Freigabe.
Erfolg liefert HTTP 204, auch beim Start des asynchronen Streams.
400 bedeutet ungültige Daten, 403 fremde Browserherkunft, 405 falsche
Methode, 413 zu große Nutzlast, 415 falscher Medientyp, 409 Konflikt
mit Sitzung, laufendem Befehl oder Zustand und 503 Transportfehler.
Spätere Streamfehler erscheinen im SSE-Status.

| Statusfeld | Inhalt |
| --- | --- |
| `session`, `devices`, `connected` | Sitzungs-ID, gefundene Namen, verbundener Name oder null |
| `enabled`, `dmxActive` | Ausgabefreigabe für diesen Tab und Streamzustand |
| `fixtures` | Liste mit `type`, `id`, `group`, `startAddress`, `battery`. Nicht ermittelte Werte sind null |
| `received`, `lastWrite`, `message` | Empfangene Bytes der Verbindung, zuletzt angezeigtes Schreibpaket in Hex oder null, Bedienhinweis |
| `rate` | null oder `current`, `peak`, `sustained` in Hz. Fenster mindestens 1 s, Maximum der Fenster und eingefrorener Mittelwert bis zum ersten Fensterende nach mindestens 10 s |

## Messergebnisse und Reproduktion

| Kanäle | Bestätigung | Frames | Dauer | Ø Senderate | Spitze | Beobachtung |
| ---: | --- | ---: | ---: | ---: | ---: | --- |
| 64 | jedes Paket | 62 | 15,030 s | 4,13 Hz | 4,18 Hz | Referenz im Vergleich |
| 64 | letztes Paket je Frame | 155 | 15,093 s | 10,27 Hz | 11,43 Hz | sichtbar flüssiger |
| 64 | letztes Paket je Framepaar | 158 | 15,033 s | 10,51 Hz | 12,61 Hz | Aussetzer, zusätzlich 20 ms Pause innerhalb des Paars |
| 96 | letztes Paket je Frame | 118 | 15,093 s | 7,82 Hz | 9,52 Hz | Abweichungen, Ø der ersten 10 s 7,84 Hz |

Der frühere 16-Kanal-Versuch mit 136 bestätigten Writes und je 60 ms
Zusatzpause prüfte die Adressierung. Der erste 64-Kanal-Lauf erreichte
4,16 Hz im Mittel und 4,17 Hz Spitze. Der direkte Vergleich oben war
ein eigener Lauf. Die zweite Variante lieferte bei acht Spots rund die
2,5-fache Senderate der Referenz. Eine tatsächliche optische Bildrate,
Paketverluste und Ende-zu-Ende-Latenz wurden nicht gemessen.

Offline im Projektverzeichnis, ohne BLE-Verbindung und Lichtausgabe

```sh
npm run ape:test
npm run ape:test -- --compare
npm run ape:test -- --full
```

`--connect APE-9-0-1234` mit dem tatsächlichen Namen ergänzt die
Geräteprüfung für 30–60 s. Die CLI hält die letzte Meldung jeder ID
dieses Durchlaufs. Der Fronttest erwartet acht eindeutige Startadressen
in Gruppe 1. `--full` erwartet zusätzlich die vier Backspots in Gruppe 2
und genau zwölf Geräte. `--compare` und `--full` schließen sich aus.
Nur `--live` mit interaktiver Eingabe von `LICHT` aktiviert den Lichttest.
Die CLI versucht auch bei Abbruch zwei bestätigte Nullframes. Details
zu [Testablauf und Beobachtungen](../../dmx/README.md#hardwaretest-für-acht-front-apecoins).

## Quellen und Grenzen

- [BLE-Adapter](../../../../src/infrastructure/ape-ble.ts), [Sitzungssteuerung](../../../../src/infrastructure/ape-lights.ts), [Nachrichten und Parser](../../../../src/domain/ape-lights.ts), [Regler](../../../../src/application/ape-faders.ts), [DMX-Encoder](../../../../src/domain/ape-ble-dmx.ts) und [Test-CLI](../../../../src/scripts/ape-test.ts)
- [IVIanuu/apelabs, archivierte Revision vom 13.03.2024](https://archive.softwareheritage.org/browse/revision/0fc78344c4668f412a8d9867c9758847d3e024f9/) als Referenz für UART, Gruppen und Identifikation. ProDJ Beats verwendet TypeScript.
- [Firmware-Fundstellen und SHA-256](../README.md#einzeladressierung-per-uid) aus App 2.8.3 und [DMX-Offsets](../../dmx/README.md#dmx-über-ble). Die untersuchten Vergleichsabbilder WAPP 3.8.2 und Single Pixel Light 7.3.0 sind vom realen CONNECT 3.8.4 zu unterscheiden.
- [Herstellerhandbuch CONNECT](https://apelabs.com/de/manual/connect/operation.html) und [DMX-Guide, Seite 4](https://apelabs.com/manual-assets/media/shared/dmx-guide.pdf#page=4) für die Betriebsarten. Die hier beschriebenen BLE-Bytes stammen aus der Projektanalyse.
