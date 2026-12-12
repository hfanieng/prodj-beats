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

| Position | Startadressen in Reihenfolge | Belegte Kanäle |
| --- | --- | --- |
| Links L1–L4 | 1, 9, 17, 25 | 1–32 |
| Rechts R1–R4 | 33, 41, 49, 57 | 33–64 |
| Boden B1–B4 | 65, 73, 81, 89 | 65–96 |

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
