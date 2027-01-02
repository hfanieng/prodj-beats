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

## Signalweg für Fronttruss und Backtruss

**Stand 13.12.2026 · [Issue #9](https://github.com/hfanieng/prodj-beats/issues/9).**
Am vorhandenen Aufbau wurde der Gruppenfilter bestätigt. Ein CONNECT sendet
entweder an die Fronttruss in Gruppe 1 oder an die Backtruss in Gruppe 2.
Beide Traversen bleiben in der Vorschau sichtbar, weil diese das gesamte
gesendete Universum vor dem Funkfilter zeigt. Die DMX-Adresse bestimmt
die Kanäle innerhalb der erreichbaren Gruppe.

Für gleichzeitigen Betrieb bei unveränderten Gruppen planen wir zwei
CONNECT mit fester Gruppenzuordnung. Ein aktiver DMX-Splitter hinter dem
vorhandenen Ausgang verteilt dasselbe Universum auf beide Sender.

```mermaid
flowchart LR
    app["ProDJ Beats"] -->|Art-Net · Universum 1| net["NET-2 · Port 1"]
    net -->|DMX512| split["DMX-Splitter"]
    split -->|DMX 1–512| front["CONNECT · Gruppe 1"]
    split -->|DMX 1–512| back["CONNECT · Gruppe 2"]
    front -->|Funk| f["Front links und rechts · DMX 1–64"]
    back -->|Funk| b["Back Mitte · DMX 65–96"]
```

Alternativ können zwei DMX-Ausgänge desselben Nodes das Universum spiegeln,
sofern das verwendete Modell diese Zuordnung unterstützt. In Connections
bleibt das Paar aus IP-Adresse und Universum ein einziges Ziel. Bei der
Bestandsaufnahme meldete der NET-2 Port 1 als Ausgang auf Universum 1 und
Port 2 als Eingang auf Universum 2. Port 2 ist in dieser Konfiguration kein
zweiter Ausgang. Der Aufbau wurde nicht umkonfiguriert.

### Abnahme mit zwei Sendern

Vor der Freigabe Firmware, Pairing-Netz, Sendergruppen, Ausgang und Universum
protokollieren. Die folgenden Phasen erst bei reservierter Anlage mit
8 % Master durchführen. Zwischen den Phasen Blackout setzen und alle
unbeteiligten Leuchten auf unerwartete Reaktionen prüfen.

| Phase | Front · Gruppe 1 | Back · Gruppe 2 | Hardware |
| --- | --- | --- | --- |
| Nur L1 | L1 rot | dunkel | offen |
| Nur B1 | dunkel | B1 warmweiß | offen |
| L1 und B1 | L1 rot | B1 warmweiß | offen |
| Alle zwölf | L1–L4 und R1–R4 rot | B1–B4 warmweiß | offen |
| Nullwerte und separater Blackout | dunkel | dunkel | offen |

Das [Standard-Rig](../../../src/domain/rig.ts) ordnet den zwölf Lichtpositionen
das vorhandene RGBW-Profil mit acht Kanälen und ihre DMX-Startadressen zu.
Daraus entsteht der gemeinsame Patch für Vorschau und Ausgabe.
Unter **Rigs** (`/rigs/`) zeigt die Hierarchie den **Fronttruss** mit den
Bereichen **Links** (L1–L4) und **Rechts** (R1–R4). Die Positionen B1–B4 liegen
direkt unter **Backtruss**. Das gilt auch beim Laden des bisherigen Standard-Patches.
Die Fixture-Listen verwenden das gemeinsame Listenmuster aus Compliance Tools.
Über den Stift in der ersten Spalte lassen sich Traverse, Lichtposition und
DMX-Startadresse einer Platzierung bearbeiten. Das Anlegen und Verwalten von
Fixtures gehört zur [Fixture-Verwaltung](https://github.com/hfanieng/prodj-beats/issues/13)
unter `/fixtures/`. Der Dev-Server lädt die bisherigen Fixtures beim ersten
Aufruf anhand ihrer Lichtposition in den Katalog. Im Standard-Rig sind das
zwölf ApeLights. Neue oder umbenannte Fixtures werden zusammen mit den
Rig-Entwürfen unter `.local/rig-patch.json` gespeichert. Eine Platzierung
verweist auf den Fixture-Schlüssel, sodass eine Namensänderung die DMX-Adresse
erhält. **Fixture platzieren** bietet die freien Einträge aus dem Katalog an.
Im Feld **Traverse** legt **Traverse hinzufügen …** eine neue Traverse im
Entwurf an, ordnet das Fixture direkt zu und öffnet das Namensfeld.
Enter im gültigen Traversenname führt zur Lichtposition des Fixtures.
Sind alle vorhandenen Positionen belegt, öffnet sich das Formular für eine
neue Position.
Zum Entfernen einer belegten Traverse zuerst ihre ApeLights umordnen.
Nach der Auswahl einer Traverse lässt sich im Fixture-Eintrag über
**Position hinzufügen** eine neue Lichtposition anlegen und direkt zuordnen.
Der Positionsname ist im Rig eindeutig. Unter **Lichtsignal übernehmen von**
wird festgelegt, welche Standardposition das Lichtsignal für die zusätzliche
Position liefert. Die neue Position steht nach dem Speichern im
Rig-Positionsdropdown unter **Fixtures** zur Verfügung.
Eine neu angelegte Position kann mehrere Fixtures aufnehmen. Sie nutzen
dasselbe Lichtsignal und behalten ihre eigenen DMX-Startadressen.
Die zwölf Standardpositionen bleiben jeweils einzeln belegbar.
Die Feldprüfung meldet fehlende Werte, Eindeutigkeitsfehler bei Standardpositionen,
Startadressen außerhalb von 1–505 und überlappende Kanäle.
**Entwurf speichern** legt einen gültigen Entwurf auf dem Dev-Server unter
`.local/rig-patch.json` ab. Beim Neuladen lädt Rigs den gespeicherten Entwurf.
**Für DMX übernehmen** speichert ihn und schaltet den gemeinsamen Patch für
Vorschau, DMX Control und Ausgabe um. Der zuletzt übernommene Patch wird auch
nach einem Serverneustart geladen. Die physische Ausgabe wird in **Connections**
freigegeben. Die Acht-Kanal-Belegung der Leuchten muss zum Patch passen.
Die Lighting-Vorschau zeigt die konfigurierte Midtruss zwischen Front- und
Backtruss. Platzierungen, die nur im gespeicherten Entwurf stehen, sind als
solche gekennzeichnet. Die geöffnete Vorschau lädt Änderungen am Rig nach,
auch wenn die ausgegebenen DMX-Adressen gleich bleiben. In **Fixtures** ist
ein Wechsel von Traverse oder Lichtposition bis zur Übernahme als **Nur im
Entwurf** gekennzeichnet. Bei einer zwischenzeitlichen Umbenennung meldet
die Adressbearbeitung einen Konflikt.
Die automatisierten Tests prüfen den gemeinsamen Patch vor der Verteilung.
Sie simulieren weder den Funkempfang noch die Reaktion der Leuchten.

### Teststand · Issue #12

- **Safari auf dem Desktop.** L1 mit Startadresse 105 als Entwurf gespeichert und
  nach dem Neuladen wiedergefunden. Patch-Datei und API zeigten 105 im Entwurf,
  der aktive Patch blieb auf Startadresse 1.
- **Safari bei Tablet-Breite (768 px).** Startadresse 506 löste die Feldmeldung
  aus und sperrte Speichern und Übernahme. Nach ausdrücklicher Übernahme von
  105 zeigten DMX Control und der lokale DMX-Loopback die neue Adresse.
- **Automatisiert.** Fünf gezielte Tests decken unter anderem Adressgrenzen,
  Konflikte, Laden, Übernahme und einen fehlgeschlagenen Schreibvorgang ab.
- **Hardware.** Die physische Ausgabe blieb deaktiviert. Der ursprüngliche
  Standard-Patch wurde wiederhergestellt und die erzeugte Testdatei entfernt.
  Die Prüfung am NET-2 und an den Leuchten bleibt offen.

### Teststand · Issue #13

- **Safari auf dem Desktop.** Test-Fixture mit dem ApeLights-Profil für acht
  Kanäle angelegt und umbenannt. Nach dem Neuladen waren der neue Name und das
  Profil im Katalog vorhanden. In `/rigs/` ließ sich das Fixture unter dem
  neuen Namen auswählen und die Aktion **Fixture platzieren** wurde aktiv.
- **Safari im Modus für responsives Design (768 px).** Fixture in Rigs
  gefiltert und ausgewählt. Anschließend den Testeintrag im Katalog entfernt.
  Nach dem Neuladen war er im Katalog und in der Rigs-Auswahl verschwunden.
- **Nachprüfung in Safari auf dem Desktop.** Ein neues Test-Fixture im
  Rig-Entwurf auf Backtruss/B4 platziert und die DMX-Startadresse von 97 auf
  105 geändert. Die doppelte Belegung blockierte das Speichern. Nachdem das
  vorhandene Fixture nur im Testentwurf aus B4 gelöst wurde, war der Entwurf
  speicherbar. Ein Reload verwarf den Testentwurf und zeigte wieder B4 mit
  Startadresse 89. Das Test-Fixture wurde aus dem Katalog entfernt.
- **Fixture-Liste.** `ListView` und `DataTable` aus dem gemeinsamen UI-Paket
  zeigen die Aktionen links. In Safari auf dem Desktop und bei 768 px blieb die
  bearbeitete Zeile beim Öffnen und Abbrechen im Blick, die Spaltenbreiten
  blieben stabil.
- **DMX-Startadresse in Fixtures.** In Safari nach Reload geprüft. Bei einem
  platzierten Fixture zeigte Rigs die neue Adresse im Entwurf, während der aktive
  Patch die bisherige Adresse behielt. Bei einem freien Test-Fixture blieb die
  optionale Adresse im Katalog gespeichert. Eine Adressüberlappung wurde direkt
  am Feld gemeldet.
- **Venue und Rig-Position.** Venue zeigt einen Platzhalter. In Safari auf dem
  Desktop öffnete der Positionslink das gewählte Fixture im Rig. Bei 768 px
  wählte der Link ein freies Fixture vor. Beim Platzieren im Entwurf wurde seine
  Katalogadresse übernommen. Der Testentwurf wurde per Reload verworfen.
- **Dropdown für Rig-Position.** In Safari bei 1920 × 1080 füllte die Liste die
  verfügbare Breite. Ein freies Fixture zeigte „–“. Eine geänderte Zuordnung
  blieb nach dem Neuladen im gespeicherten Entwurf erhalten. Nach dem Zurücksetzen
  entsprach der lokale Patch wieder dem Stand vor dem Test. Bei 768 px blieb die
  Spalte erreichbar.
- **Gemeinsame Listenfilter und Tabellenfuß.** In Safari auf dem Desktop
  wurde nach der gespeicherten Rig-Position gefiltert und über das Plus im
  Tabellenfuß ein Test-Fixture angelegt. Der aktive Filter blieb erhalten.
  Bei 768 px wurden Namen, Geräteprofile und DMX-Startadressen gefiltert,
  die Filter zurückgesetzt und der Testeintrag entfernt. Der Tabellenfuß blieb
  auch bei null Treffern sichtbar.
- **Gemeinsame Sortierung.** In Safari auf dem Desktop wurden DMX-Startadressen
  numerisch und Rig-Positionen nach der gespeicherten Zuordnung auf- und
  absteigend sortiert. Filter und Zeilenbearbeitung funktionierten bei aktiver
  Sortierung. Die Namenssortierung wurde bei 768 px in beide Richtungen geprüft.
- **Stand nach dem Test.** Der Katalog enthielt wieder zwölf Fixtures, alle
  zwölf waren in Rigs platziert. Die physische DMX-Ausgabe blieb bei der
  ursprünglichen Katalogprüfung deaktiviert.
- **Automatisiert.** 398 Tests bestanden. `npm run check` und `npm run build`
  waren erfolgreich.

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
[ProDJ Beats – vollständige Adresstabelle](../../user-manual/README.md#lokales-art-net-monitoring-mit-protokol)

## Sender aktivieren und Ausgabe prüfen

1. Den gewählten DMX-Ausgang des NET-2 mit **DMX IN** am CONNECT verbinden.
2. In den CONNECT-Einstellungen **DMX Sender** und die Funkgruppe der
   Leuchten auswählen. Für den dauerhaften Start im DMX-Betrieb **Immer in
   den ausgewählten Modus starten** einschalten. **DMX Sender aktivieren**
   wählen. Die Gruppen-LED am CONNECT zeigt die aktive Gruppe an. Ein
   kurzer Tastendruck wechselt die Gruppe.
3. In ProDJ Beats unter **Connections → DMX-Ausgabe** den NET-2 und das seinem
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
[ProDJ Beats – physische Art-Net-Ausgabe](../../user-manual/README.md#physische-art-net-ausgabe)

Stand der Handbuchprüfung: 12. Dezember 2026.

## Gegencheck mit L1 und B1

**Ein CONNECT · Vergleich der Sendergruppen.** Erreichen die Werte
eines DMX-Universums beide Leuchten, wenn sich nur die Sendergruppe ändert?
Der [DMX-Guide des Herstellers, Seite 4](https://apelabs.com/manual-assets/media/shared/dmx-guide.pdf#page=4)
verlangt eine übereinstimmende Gruppe. Die folgende Tabelle enthält die
daraus abgeleitete Erwartung. Die einzelnen Phasen wurden bisher nicht separat protokolliert.

| Ziel | Montageort | Gerätegruppe | Start | Testfarbe | Grob/Fein |
| --- | --- | ---: | ---: | --- | --- |
| L1 | Fronttruss links | 1 | 1 | Rot | DMX 1/2 |
| B1 | Backtruss Mitte | 2 | 65 | Warmweiß | DMX 71/72 |

Das Profil verwendet acht Kanäle pro Spot. Warmweiß beginnt sechs Kanäle
nach der Startadresse. Bei 100 % Farbwert, 100 % Spot-Helligkeit
und 8 % Master beträgt der 16-Bit-Wert 5243 (hexadezimal `14 7B`).
Alle anderen Kanäle bleiben null.

### Offline prüfen

Im Projektverzeichnis ausführen. Der [Regressionstest](../../../src/infrastructure/ape-dmx-patch.test.ts)
verwendet die echte manuelle DMX-Berechnung und den ArtDmx-Encoder im Speicher.
Er prüft Universum 1, alle 512 Nutzbytes jeder Phase und Blackout.
Ein zweiter Test prüft jede der 48 RGBW-Komponenten einzeln sowie beide
Traversen gemeinsam auf DMX 1–96. Die übrigen Kanäle bleiben null.
Er öffnet keinen Socket, ändert keine Serverwerte und greift nicht auf BLE zu.

```sh
node --test --import tsx src/infrastructure/ape-dmx-patch.test.ts
```

### Späterer Hardwarelauf nach Freigabe

1. Gerätegruppen und Patch unverändert lassen. Nur den CONNECT in den
   DMX-Sendermodus versetzen. NET-2 Port 1 (Ausgang, Universum 1 laut
   letzter Erkennung) mit DMX IN verbinden. Andere Zuspieler ausschließen.
   Während des Versuchs die physische Ausgabe für diesen Aufbau reservieren.
2. Vor dem Aktivieren der physischen Ausgabe in [DMX Control](http://localhost:4325/dmx/)
   Blackout einschalten, Manuell wählen, alle Farbregler auf null setzen.
   Master auf 8 %, Helligkeit von L1 und B1 auf 100 %. Erst dann unter
   [Connections](http://localhost:4325/connections/) den NET-2 und das
   geprüfte Universum auswählen und die Ausgabe freigeben.
3. Am CONNECT Gruppe 1 anhand der LED prüfen. Pro Phase bei aktivem
   Blackout die beiden Farbregler einstellen, dann Blackout für etwa
   drei Sekunden lösen. Beobachten, Blackout wieder einschalten und
   Dunkelheit prüfen. Bei unerwarteter Reaktion abbrechen und Befund notieren.
4. Erst bei dunklen Spots am CONNECT zur Gruppe 2 wechseln. Dieselben
   vier Phasen mit unverändertem Art-Net-Universum wiederholen. Keine
   Gerätegruppen, DMX-Adressen oder Patchwerte ändern.
5. Mit beiden Farbreglern auf null und aktivem Blackout beenden.
   Physische Ausgabe deaktivieren, erst danach die Ausgangseinstellungen
   wiederherstellen. Den vorherigen Senderzustand dokumentieren.

| Phase | L1 Rot | B1 Warmweiß | Erwartung Sender G1 | Ist G1 | Erwartung Sender G2 | Ist G2 |
| --- | ---: | ---: | --- | --- | --- | --- |
| Nur L1 | 100 % | 0 % | L1 rot | offen | dunkel | offen |
| Nur B1 | 0 % | 100 % | dunkel | offen | B1 warmweiß | offen |
| Beide | 100 % | 100 % | L1 rot | offen | B1 warmweiß | offen |
| Nullwerte | 0 % | 0 % | dunkel | offen | dunkel | offen |

**Auswertung:** Reagiert jeweils nur die gewählte Gruppe, greift die
Gruppenfilterung beim getesteten Aufbau. Für gruppenübergreifenden Empfang
müssen bei unveränderter Sendergruppe beide Einzelphasen und die gemeinsame
Phase reproduzierbar zur richtigen Farbe führen. Stehen gebliebene Werte
nach einem Wechsel zählen nicht als Empfang. Reagiert ein Spot auch in
seiner eigenen Gruppe nicht, ist der Vergleich für ihn nicht aussagekräftig.
Firmware, Pairing-Netz, Sender-LED, Port, Universum, beide sichtbaren
Reaktionen und unerwartete weitere Spots je Lauf protokollieren.

## DMX über BLE

Die [Bluetooth-Spezifikation](../connect/blutooth/README.md) beschreibt den separaten App-Modus.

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
ordnet Grün vor Blau an. Mit dem früheren Maxi-Profil waren Grün und Blau
am Art-Net-Aufbau sichtbar vertauscht. Art-Net, Vorschau und BLE verwenden
jetzt dasselbe ApeCoin-Profil. Zur Kontrolle an L1 Grün (3/4) und Blau (5/6)
einzeln prüfen. Die physische Bestätigung nach der Korrektur steht aus.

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

Unterstützt der CONNECT 34 Byte ohne Antwort, sendet Ape Lights die
Ankündigung und die ersten drei Fragmente ohne Einzelbestätigung.
Das letzte Fragment wird bestätigt. Für Nullframes und bei fehlender
Unterstützung wartet der Sender auf jede einzelne Antwort. Auch bei unveränderten Reglern wiederholt er den aktuellen Stand.
Die Anzeige zählt vollständige Fünferfolgen pro verstrichener Sekunde.
**Spitze** ist der größte Wert eines Messfensters von mindestens einer
Sekunde. **Ø 10 s** hält den Mittelwert vom Start bis zum ersten Fensterende
nach mindestens zehn Sekunden fest. Der nächste Start setzt die Messung zurück.
Die Rate zählt gesendete Frames nach der letzten Antwort. Für die
sichtbare Aktualisierungsrate wären zusätzliche Messungen am Licht nötig.

Der [96-Kanal-Test](#hardwaretest-mit-zwölf-apecoins) prüft den Betrieb
mit zwei getrennten Gruppen. Die Anzeige von ID und Gruppe am Regler
beruht auf der gemeldeten Adresse und belegt keine Lichtreaktion.

## Hardwaretest für acht Front-ApeCoins

Im Projektverzeichnis in einem eigenen VS-Code-Terminal ausführen. Der Test
verwendet den BLE-Adapter direkt und braucht keinen Dev-Server. Die Vorschau
öffnet keine Bluetooth-Verbindung.

```sh
npm run ape:test
```

**Vorbereitung am Aufbau.** Ape Lights vom CONNECT trennen, Hersteller-App
schließen, keine DMX-Zuspielung. CONNECT im App-Modus ohne Pairing-Netz.
Die acht Front-ApeCoins in Gruppe 1 im 8-Kanal-Modus einschalten.
Die Backtruss in Gruppe 2 separat beobachten oder ausschalten. Der Test
sendet ausschließlich DMX 1–64 an Gruppe 1.
Bei den folgenden Befehlen den Beispielnamen durch den eigenen CONNECT ersetzen.

**Adressprüfung ohne Lichtbefehle.** Der Test sammelt 30 bis 60 Sekunden lang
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
anonymisieren.

### Messung am 12. Dezember 2026

Der CONNECT (zuletzt dokumentierte Firmware 3.8.4) meldete alle zwölf
ApeCoins mit den erwarteten Startadressen. Für diesen Lauf blieb die
Backtruss eingeschaltet. Vor dem Start wurde zusätzlich zu `checkFront`
die vollständige Belegung von Gruppe 2 geprüft.

| Traverse | Position | Gruppe | DMX-Startadressen | Testumfang |
| --- | --- | --- | --- | --- |
| Fronttruss | Links | 1 | 1, 9, 17, 25 | Lauflicht und Verlauf, Grün und Blau an L1 |
| Fronttruss | Rechts | 1 | 33, 41, 49, 57 | Lauflicht und Verlauf |
| Backtruss | Mitte | 2 | 65, 73, 81, 89 | Adressprüfung, keine Kanalwerte gesendet |

`runFrontTest` übertrug in der Messphase 63 vollständige 64-Kanal-Frames
in 15,153 s (252 bestätigte BLE-Schreibvorgänge). Der Mittelwert lag bei
**4,16 Hz**, die Spitze bei **4,17 Hz**. Zwischen zwei vollständigen
Frames lagen im Mittel 241 ms. Beide abschließenden Nullframes wurden
vom CONNECT bestätigt. Die sichtbare Reaktion ist separat zu bewerten.

### Vergleich der BLE-Schreibmodi

Der Test verwendet denselben 64-Kanal-Verlauf mit maximal 8 % für drei
Messphasen von je mindestens 15 Sekunden. Der Adresscheck bleibt aktiv.
Das Lauflicht entfällt. Vor jeder Phase sendet der Test einen Nullframe,
danach zwei, jeweils mit Bestätigung jedes Pakets. Zwischen den Phasen
liegen zusätzlich 1,5 s Pause. Ohne `--live` bleibt die Ausgabe gesperrt.

```sh
npm run ape:test -- --compare
npm run ape:test -- --connect APE-9-0-1234 --compare --live
```

Der CONNECT bot am 12. Dezember 2026 auf der UART-Schreibcharakteristik
`write` und `writeWithoutResponse` an. CoreBluetooth meldete 34 Byte
Nutzlast für unbestätigtes Schreiben. In `@stoprocent/noble` 2.8.0
(`lib/mac/src/ble_manager.mm`, Methode `write:service:characteristic:data:withoutResponse:`)
löst die unbestätigte Variante den lokalen Callback direkt nach Übergabe
an CoreBluetooth aus. Daher wartet der Test spätestens beim achten Paket
auf eine Antwort. Diese bestätigt nur den einzelnen Schreibvorgang.

| Bestätigung | Frames | Dauer | Ø Senderate | Spitze | Bestätigte Pakete |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jedes Paket | 62 | 15,030 s | 4,13 Hz | 4,18 Hz | 248 von 248 |
| Letztes Paket je Frame | 155 | 15,093 s | 10,27 Hz | 11,43 Hz | 155 von 620 |
| Letztes Paket je Framepaar | 158 | 15,033 s | 10,51 Hz | 12,61 Hz | 79 von 632 |

Beim Framepaar wartet der Sender nach dem ersten Frame 20 ms. Der Vergleich
mit dem zweiten Lauf enthält damit auch eine Änderung des Timings. Die
Spitze bezieht sich auf ein Fenster von mindestens einer Sekunde. Alle
abschließenden Nullframes wurden per BLE bestätigt. Die Zahlen messen
die Senderate am Mac. Paketverluste und sichtbare Aktualisierungen an den
Leuchten lassen sich daraus nicht ableiten. Ape Lights nutzt jetzt die zweite Variante für die 96-Kanal-Ausgabe.

**Sichtprüfung am Aufbau.** Der Nutzer beobachtete im zweiten Lauf einen
flüssigeren Verlauf und im dritten Aussetzer. Für weitere Tests mit acht
Frontspots ist daher eine Bestätigung je Frame vorzuziehen. Die zusätzliche
Senderate von 0,24 Hz beim Framepaar ging mit sichtbaren Aussetzern einher.
Die Ursache ist offen. Eine optische Messung der tatsächlichen Rate steht aus.

## Hardwaretest mit zwölf ApeCoins

`--full` erwartet genau acht Frontspots in Gruppe 1 und vier Backspots in
Gruppe 2 gemäß Patch. Es wird ein einziger Datenstrom für Gruppe 1 gesendet,
ohne Änderung der Gruppenzuordnung. Die Schreibweise entspricht der
Einzelsteuerung mit Bestätigung am Frameende. Fehlt die Unterstützung
für 34 Byte ohne Antwort, startet dieser Vergleich nicht.

```sh
npm run ape:test -- --full
npm run ape:test -- --connect APE-9-0-1234 --full --live
```

Der zweite Befehl benötigt die Freigabe wie beim Fronttest. Der Ablauf
adressiert nacheinander L1–L4, R1–R4 und B1–B4 einzeln mit Warmweiß,
dann L1 mit Grün und Blau. Es folgen 15 s Rot-Warmweiß-Verlauf auf
allen zwölf Positionen bei maximal 8 % und zwei Nullframes für DMX 1–96.

**12. Dezember 2026.** Beim ersten Versuch fehlte die Statusmeldung von
L4 (DMX 25) nach 60 s. Die Ausgabe blieb aus. Beim zweiten Versuch
stimmten alle zwölf Adressen und Gruppen. Der CLI-Test sendete 118 Frames
in 15,093 s mit 118 bestätigten von 590 Schreibvorgängen. Die Senderate
betrug im ersten 10-s-Fenster 7,84 Hz, insgesamt 7,82 Hz und in der
Spitze 9,52 Hz. Für beide abschließenden Nullframes wurden alle zehn
Schreibvorgänge bestätigt.

Der Nutzer meldete bei der Sichtprüfung Abweichungen. Die Reaktion aller
zwölf Positionen und insbesondere die Erreichbarkeit von Gruppe 2 über
denselben Datenstrom sind damit noch offen.
