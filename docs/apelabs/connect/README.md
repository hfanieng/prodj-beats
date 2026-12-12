# Ape Labs CONNECT

## Kommunikationsaufbau

Durchgezogene Pfeile zeigen die bestehenden Verbindungen. Der gestrichelte
Pfeil zeigt den geplanten direkten Bluetooth-Ausgang von ProDJ Beats.

```mermaid
flowchart LR
    beats["ProDJ Beats"] -->|Art-Net| nodeDMX["Showtec NET-2"]
    nodeDMX -->|DMX-Kabel| bridge["Ape Labs CONNECT"]
    app["Ape Labs App"] -->|Bluetooth LE| bridge
    beats -.->|Bluetooth LE · Lichtwerte je Leuchte| bridge
    bridge -->|Ape Labs Funk · 2,4 GHz| coins["ApeCoins"]
    bridge -->|Ape Labs Funk · 2,4 GHz| fixtures["Weitere Ape Labs Leuchten"]
    remote["Ape Labs Remote Control"] -->|Ape Labs Funk| coins
    remote -->|Ape Labs Funk| fixtures
```

Die [Remote Control](../remotecontrol/README.md) sendet direkt an die
Leuchten und benötigt dafür keinen CONNECT.

Im [DMX-Senderbetrieb](../dmx/README.md) überträgt der CONNECT das eingehende Universum an die
gewählte Funkgruppe. Bluetooth kann in diesem Modus deaktiviert sein.
Für die App-Steuerung wechselt der CONNECT in den Bluetooth-Betrieb.

## Direkte Bluetooth-Steuerung aus ProDJ Beats

Ziel ist, jede Leuchte einzeln anzusteuern und die vier App-Gruppen
beizubehalten. Der CONNECT übernimmt weiterhin die Funkübertragung zu den
Leuchten. Damit könnten die Hersteller-App, der Showtec NET-2 und das
DMX-Kabel für diesen Steuerweg entfallen.

## Ape Lights Testseite

1. CONNECT im App-Modus starten. Die Verbindung in der Hersteller-App
   trennen, damit der CONNECT wieder in der Gerätesuche erscheint.
2. In [Ape Lights](http://localhost:4325/apelights/) **Geräte suchen**
   wählen. Die Suche läuft auf dem Mac mit dem Dev-Server. Falls macOS
   beim ersten Versuch nach Bluetooth-Zugriff fragt, die Suche nach der
   Freigabe erneut starten.
3. CONNECT auswählen, **Verbinden** und den Empfangszähler prüfen.
   Die Gruppenwahl bestimmt das Ziel des nächsten Befehls. Ein Klick
   allein sendet nichts und ändert weder die DMX-Startgruppe des CONNECT
   noch die Gruppenzuordnung der Leuchten.
4. Für einen Lichttest die Funkgruppe wählen, **Lichtausgabe freigeben**
   und **Blinken** bei einer gemeldeten Leuchte testen. Dieser einzelne
   Identifikationsbefehl adressiert die Geräte-ID unabhängig von der Gruppe.
   Für **Standlicht** z. B. Rot 255 und Dimmer 10 % einstellen. Fünf
   BLE-Schreibvorgänge im Abstand von mindestens 200 ms setzen Strobo,
   Musikmodus und Geschwindigkeit auf null und senden Dimmer und RGBW.
   Die Einzeltasten senden weiterhin nur den jeweiligen Wert.
   **Gruppe abdunkeln** sendet Dimmer 0.
   Die BLE-Bestätigung belegt den Schreibvorgang. Die Reaktion an den
   Leuchten separat prüfen.
5. Beim Trennen, Verbindungsverlust oder Schließen des steuernden Tabs
   erlischt die Freigabe. Trennen sendet keinen Blackout.

Der TypeScript-Adapter nutzt `@stoprocent/noble` mit CoreBluetooth und den
Nordic UART Service. Die Testseite sendet einzelne Gruppenbefehle unabhängig
von der Art-Net-Automatik. Die Gruppen 1 bis 4 entsprechen den hexadezimalen
Masken `01`, `02`, `04` und `08`. Beispiel für Gruppe 3 mit 47 % Helligkeit
ist `44 44 04 01 2F`. Die statische Farbe verwendet `44 44 <Maske> 04 1E`
gefolgt von je einem Byte für Rot, Grün, Blau und Warmweiß.

Protokollreferenz vom 13. März 2024 aus IVIanuu/apelabs
([WappRemote](https://archive.softwareheritage.org/browse/content/sha1_git:ecbb2cbbf30376753f7694cfdedb72e7d28aa409/),
[ApeLabsConfigApplier](https://archive.softwareheritage.org/browse/content/sha1_git:171f784643ac9f422947565460ae6abf8fb53b5b/)).

**Hardwarestand vom 12. Dezember 2026** – Mit Firmware 3.8.4 fand die
Testseite den CONNECT nach dem Trennen in der weiterhin geöffneten
Hersteller-App. ProDJ Beats stellte selbst die Verbindung her und empfing
Meldungen von sechs ApeCoins in Gruppe 1. Der Nutzer beobachtete
trotz bestätigter BLE-Schreibvorgänge keine Lichtreaktion. Der letzte
dokumentierte Farbbefehl enthielt vier Nullwerte. Die Wirkung von
Standlicht und Identifikation auf Firmware 3.8.4 ist noch zu prüfen.
Die Befehle stammen aus ApeLabsConfigApplier und LightRepository.
Die Reihenfolge des Standlichttests ist eine eigene Testfolge.
Für die Identifikation senden wir einmal `48 64 <ID in 3 Bytes, Little Endian>`.
Eine Einzelsteuerung der Farbe ist damit noch nicht belegt.

### Geräte am CONNECT

Die dritte Karte zeigt die Geräte, die der verbundene CONNECT innerhalb
der letzten 35 Sekunden gemeldet hat. Dazu genügt die BLE-Verbindung bei
gesperrter Lichtausgabe. Der CONNECT selbst zählt nicht mit. Die Liste
wird beim Trennen geleert. Ausbleibende Meldungen lassen offen, welche
Geräte im CONNECT gespeichert sind.

Die Meldungen `0x52` und `0x53` liefern Typ und eine 24-Bit-Geräte-ID.
Die Karte zeigt die Funkgruppe, soweit übermittelt, und für LightCan
den Akkustand. Unbekannte Typen erscheinen mit ihrem Typcode, fehlende
Werte als Strich. Grundlage sind
[LightRepository](https://archive.softwareheritage.org/browse/content/sha1_git:c0083b6cb69e6e26cd95f90473e7b97515425ff6/)
und [Devices](https://archive.softwareheritage.org/browse/content/sha1_git:7557c3de077305886b58aa8d66727e523c5aa827/)
aus dem archivierten Stand vom 13. März 2024.
