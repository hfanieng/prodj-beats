# DMX-Steuerung mit Ape Labs CONNECT

## Signalweg in ProDJ Beats

```mermaid
flowchart LR
    beats["ProDJ Beats"] -->|Art-Net · UDP 6454| nodeDMX["Showtec NET-2"]
    nodeDMX -->|DMX-Ausgang → DMX-Eingang| bridge["CONNECT als DMX-Sender"]
    bridge -->|Ape Labs Funk · eine Gruppe| lights["ApeCoins und weitere Leuchten"]
```

Der NET-2 gibt das gewählte Art-Net-Universum über einen DMX-Ausgang aus.
Der [CONNECT](../connect/README.md) überträgt die 512 Kanäle per Funk in
**eine der vier Gruppen**. Für unseren Aufbau mit einem CONNECT müssen
alle zwölf Spots derselben Funkgruppe wie der Sender angehören. Gruppe 1
ist frei wählbar, ebenso funktionieren laut Handbuch die Gruppen 2 bis 4.
Die Nummer der Funkgruppe ist unabhängig vom Art-Net-Universum des NET-2.

Jede Gruppe eines Pairing-Netzes hat einen eigenen DMX-Patch. Wer die
Leuchten für die [Remote Control](../remotecontrol/README.md) auf vier
Gruppen verteilt, erreicht mit einem CONNECT im DMX-Sendebetrieb jeweils
die ausgewählte Gruppe. Für bis zu vier gleichzeitige Funkuniversen sieht
Ape Labs mehrere CONNECTs vor. Der Notfallmodus ab Firmware 3.8.4 kann
bei Stromausfall alle Gruppen auf Weiß schalten. Diese Sonderfunktion
verteilt keine individuellen DMX-Werte auf vier Gruppen.

Quellen: [Ape Labs – DMX-Sender und Gruppenauswahl](https://apelabs.com/de/manual/connect/operation.html),
[Wireless DMX über CONNECT](https://apelabs.com/en/manual/apecoin/control.html),
[DMX-Patch und Notfallmodus](https://apelabs.com/de/manual/connect/app-control.html)

## Leuchten einrichten

1. CONNECT in der App-Steuerung starten und die Ape Labs App verbinden.
   Bei aktivem Pairing das gemeinsame Pairing-Netz auswählen. In der
   Geräteliste die Funkgruppe der Leuchten prüfen.
2. Unter **Mehr → DMX-Patch** die Gruppe auswählen. Für die ApeCoins
   **8 Kanäle (16 Bit)** einstellen. Bei anderen Modellen zuerst die
   Kanalbelegung mit dem Gerätehandbuch abgleichen.
3. Jeden Geräteblock auf seine Startadresse ziehen. Die zugehörige Leuchte
   blinkt zur Identifikation. Überlappungen prüfen und **Änderungen
   übernehmen** wählen. Überlappende Kanäle steuern mehrere Leuchten mit
   denselben Werten.

| Truss | Position | Spots | DMX-Startadressen | Kanäle |
| --- | --- | --- | --- | --- |
| Fronttruss | Links | L1–L4 | 1, 9, 17, 25 | 1–32 |
| Fronttruss | Rechts | R1–R4 | 33, 41, 49, 57 | 33–64 |
| Backtruss | Mitte | B1–B4 | 65, 73, 81, 89 | 65–96 |

Jeder Spot belegt acht aufeinanderfolgende Kanäle. Rot, Grün, Blau und
Warmweiß verwenden jeweils zuerst den Grobwert und dann den Feinwert.
Bei R1 liegen beispielsweise Rot und Rot fein auf den Kanälen 33 und 34.

Quellen: [ApeCoin – DMX-Kanalbelegung](https://apelabs.com/en/manual/apecoin/dmx.html),
[ProDJ Beats – vollständige Adresstabelle](../../../README.md#lokales-art-net-monitoring-mit-protokol)

## Sender aktivieren und Ausgabe prüfen

1. Den gewählten DMX-Ausgang des NET-2 mit **DMX IN** am CONNECT verbinden.
2. In den CONNECT-Einstellungen **DMX Sender** und die Funkgruppe der
   Leuchten auswählen. Für den dauerhaften Start im DMX-Betrieb **Immer in
   den ausgewählten Modus starten** einschalten. **DMX Sender aktivieren**
   wählen. Die Gruppen-LED am CONNECT zeigt die aktive Gruppe an. Ein
   kurzer Tastendruck wechselt die Gruppe.
3. In ProDJ Beats unter **Connections → Art-Net** den NET-2 und das seinem
   Ausgang zugeordnete Universum wählen. **DMX Control** aktivieren.
4. Unter **DMX Control → Manuell** bei aufgehobenem Blackout und geöffnetem
   Master zunächst nur L1 mit geringer Helligkeit auf Rot setzen. Danach
   L2 einzeln prüfen. So lassen sich vertauschte Adressen und gemeinsam
   reagierende Spots erkennen. Der UDP-Sendestatus allein bestätigt den
   Empfang an der Leuchte nicht.

Im DMX-Betrieb sperrt der CONNECT den App-Zugriff. Für Änderungen am Patch
bei gespeichertem DMX-Startmodus den ausgeschalteten CONNECT durch etwa
sechs Sekunden Tastendruck starten. Die Gruppen-LEDs zählen von 4 bis 1
herunter. Sobald alle einmal gemeinsam blinken, den Taster loslassen.
Bei gespeichertem Startmodus **App-Steuerung** genügt ein normaler Neustart.

Quellen: [CONNECT – Betriebsmodus wechseln](https://apelabs.com/de/manual/connect/operation.html),
[ProDJ Beats – physische Art-Net-Ausgabe](../../../README.md#physische-art-net-ausgabe)

Stand der Handbuchprüfung: 12. Dezember 2026.

## DMX über BLE

Am 12. Dezember 2026 bestätigte der Nutzer den sichtbaren Farbtausch
zweier ApeCoins in Gruppe 1 mit CONNECT 3.8.4 im App-Modus. Der Versuch
verwendete einen separaten CoreBluetooth-Client und den vorhandenen
TypeScript-DMX-Encoder. Der Versuch benötigte keinen Art-Net-Ausgang.

| Sequenz | DMX 1–8 | DMX 9–16 |
| --- | --- | --- |
| 1–32 | Rot 8 % | Warmweiß 8 % |
| 33–64 | Warmweiß 8 % | Rot 8 % |
| 65–68 | Nullwerte gesendet | Nullwerte gesendet |

Der CONNECT bestätigte 136 Schreibvorgänge zu je 34 Byte über Nordic UART.
Auf jede Bestätigung folgte eine Pause von 60 ms. Jeder Stand bestand aus
einer Ankündigung und einem Datenpaket mit je 32 Funkbytes hinter dem
BLE-Präfix. Die beiden Leuchten wählen ihre Werte über die DMX-Startadresse.
Das Feld für die Sender-ID in der Ankündigung gehört zum CONNECT.

- `59 03` mit `apw` kündigt Gruppe 1, Funkkanal 5, Sequenz und 16 Kanäle an.
- `59 05` mit `44 91 01`, Sequenz, `00 A0` und Startcode 0 überträgt
  16 unkomprimierte Kanalwerte ab DMX 1 im letzten und einzigen Fragment.
- Die letzte Funkposition enthält die Summe der ersten 31 Funkbytes
  plus `60` bzw. `5F` (hexadezimal), auf ein Byte begrenzt.

Die [Offline-Reproduktion](../../../src/domain/ape-ble-dmx.test.ts) verwendet
eine synthetische Sender-ID. Grundlage sind die [lokal untersuchten
Firmwarepakete](../connect/README.md#einzeladressierung-per-uid), insbesondere
WappApp.bin bei Offset `0x5B8A`, `0x5E88` und `0x5F20` sowie zephyr.bin
bei `0x7778` und `0x77D4`.

Offen sind weitere Gruppen, Pairing-Netze, mehrere Fragmente, die Wirkung
auf Leuchten außerhalb der 16 Kanäle und die erreichbare Aktualisierungsrate.
Der Versuch prüfte Rot und Warmweiß. Das [ApeCoin-Handbuch](https://apelabs.com/en/manual/apecoin/dmx.html)
ordnet Grün vor Blau an. Das aktuelle Projektprofil verwendet Blau vor Grün.
Die BLE-Einzelsteuerung verwendet die ApeCoin-Reihenfolge. Der bestehende
Art-Net-Pfad bleibt unverändert. Grün und Blau sind an der Hardware noch zu prüfen.

## Einzelsteuerung in Ape Lights

1. CONNECT im App-Modus ohne Pairing-Netz verbinden. Alle ApeCoins
   verwenden Gruppe 1 und den 8-Kanal-Modus. Die Positionen entsprechen
   dem [Patch](#leuchten-einrichten). Eine Geräte-ID ordnet die Meldung
   einer Leuchte zu. Die Steuerung erfolgt über die DMX-Startadresse.
2. **Lichtausgabe freigeben** und **BLE-DMX starten**. Der Start sendet
   DMX 1–96 mit Nullwerten. Währenddessen sind Gruppensteuerung und
   Blinken gesperrt. Jeder der zwölf Reglerblöcke stellt RGBW und Dimmer
   für einen Spot ein. Der Dimmer startet bei 10 %, die Farben bei 0 %.
   Auch Positionen ohne aktuelle Meldung erhalten ihre Kanalwerte.
   Gleiche Startadressen bewirken identische Farben.
3. **Blackout** in der Einzelsteuerung setzt alle zwölf Dimmer auf null.
   **BLE-DMX stoppen** beendet den Strom ohne zusätzlichen Blackout.
   Entzug der Freigabe, Tab-Schließen und Verbindungsverlust beenden die
   Ausgabe ebenfalls. Nach einem Neustart ist eine neue Freigabe nötig.

### Messung der BLE-Rate

Der [Encoder](../../../src/domain/ape-ble-dmx.ts) erzeugt je Stand fünf
Schreibvorgänge zu je 34 Byte. Eine Ankündigung mit 96 Kanälen und vier
unkomprimierte Fragmente mit den Offsets 0, 24, 48 und 72 teilen sich
eine 8-Bit-Sequenznummer. Die beiden Headerbytes sind `00 30`, `18 30`,
`30 30`, `48 B0` (Little Endian, Abschlussbit nur im letzten Fragment).
Der nächste Stand übernimmt alle zwischenzeitlichen Regleränderungen.

Der Sender wartet auf jede BLE-Bestätigung und fügt keine zusätzliche
Pause ein. Auch bei unveränderten Reglern wiederholt er den aktuellen Stand.
Die Anzeige zählt vollständige Fünferfolgen pro verstrichener Sekunde.
**Spitze** ist der größte Wert eines Messfensters von mindestens einer
Sekunde. **Ø 10 s** hält den Mittelwert vom Start bis zum ersten Fensterende
nach mindestens zehn Sekunden fest. Der nächste Start setzt die Messung zurück.
Die Rate beschreibt den bestätigten Transport bis zum CONNECT. Für die
sichtbare Aktualisierungsrate wären zusätzliche Messungen am Licht nötig.

Stand 12. Dezember 2026 sind die vier Fragmente und die Messlogik mit
Testdaten geprüft. Die 96-Kanal-Ausgabe wurde noch nicht an der Hardware
gestartet. Der frühere 16-Kanal-Versuch mit Pausen liefert keinen Maximalwert.

## Hardwaretest für acht Front-ApeCoins

Im Projektverzeichnis in einem eigenen VS-Code-Terminal ausführen. Der Test
verwendet den BLE-Adapter direkt und braucht keinen Dev-Server. Die Vorschau
öffnet keine Bluetooth-Verbindung.

```sh
npm run ape:test
```

**Vorbereitung am Aufbau.** Ape Lights vom CONNECT trennen, Hersteller-App
schließen, keine DMX-Zuspielung. CONNECT im App-Modus ohne Pairing-Netz.
Nur die acht Front-ApeCoins in Gruppe 1 im 8-Kanal-Modus einschalten.
Backtruss ausschalten, da die Wirkung außerhalb von DMX 1–64 ungeprüft ist.
Bei den folgenden Befehlen den Beispielnamen durch den eigenen CONNECT ersetzen.

**Adressprüfung ohne Lichtbefehle.** Der Test sammelt 30 Sekunden lang
Meldungen und zeigt Position, Solladresse und gemeldete IDs an. Er erwartet
genau einen ApeCoin pro Startadresse. Zusätzliche Geräte in Gruppe 1,
unbekannte Gruppen, fehlende oder doppelte Adressen blockieren den Live-Test.
Die letzte Meldung pro ID zählt. Unentdeckte Geräte können trotzdem reagieren.

```sh
npm run ape:test -- --connect APE-9-0-1234
```

**Erst bei freigegebenem Aufbau mit Licht ausführen.** Nach der Eingabe
von `LICHT` im Terminal und bestandener Adressprüfung beginnt die Ausgabe
automatisch. Alle Werte auf DMX 1–64 werden überschrieben. Der Test endet
mit zwei Nullframes. Bei Ctrl+C während der Ausgabe versucht er ebenfalls,
zweimal Nullwerte zu senden. Bei Verbindungsverlust oder Schreibfehler
kann Licht stehen bleiben. Den Zustand vor Ort kontrollieren.

```sh
npm run ape:test -- --connect APE-9-0-1234 --live
```

| Phase | Sollbeobachtung |
| --- | --- |
| Fronttruss links | L1 → L2 → L3 → L4 an 1, 9, 17, 25 jeweils einzeln 2 s warmweiß |
| Fronttruss rechts | R1 → R2 → R3 → R4 an 33, 41, 49, 57 jeweils einzeln 2 s warmweiß |
| Kanalfolge | Nur L1 an DMX 1 für je 2 s grün, dann blau |
| Durchsatz | Alle acht mit versetztem Verlauf von Rot zu Warmweiß, 15 s, maximal 8 % |
| Ende | Alle acht dunkel |

Jeder Stand umfasst eine Ankündigung und drei Fragmente mit 24, 24 und
16 Kanalwerten. Nur die Messphase zählt. Der Sender wartet ohne Zusatzpause
auf vier BLE-Bestätigungen pro Stand. Das Terminal zeigt vollständige Frames,
Messdauer, Gesamtdurchschnitt und höchste Rate eines Fensters von mindestens
einer Sekunde. Das ist die beobachtete Spitze für 64 Kanäle mit bestätigten
Schreibvorgängen. Die 96-Kanal-Ausgabe benötigt fünf Schreibvorgänge.
Die Werte sind weder direkt übertragbar noch ein Nachweis der sichtbaren Rate.

Je Lauf Datum, Firmware, beobachtete Reihenfolge, abweichende Positionen,
Farben, Aussetzer und Terminalwerte protokollieren. Die physische Position
lässt sich nur durch Beobachtung bestätigen. Geräte-IDs vor Veröffentlichung
anonymisieren. Bisher nur offline geprüft.
