# Ape Labs CONNECT

## Kommunikationsaufbau

Durchgezogene Pfeile zeigen bestehende Verbindungen. Der gestrichelte
Pfeil zeigt die [BLE-DMX-Einzelsteuerung](../dmx/README.md#einzelsteuerung-in-ape-lights).
Alle zwölf Adressen wurden gemeldet. Die Ergebnisse für die getrennten
Gruppen stehen im [96-Kanal-Test](../dmx/README.md#hardwaretest-mit-zwölf-apecoins).

```mermaid
flowchart LR
    beats["ProDJ Beats"] -->|Art-Net| nodeDMX["Showtec NET-2"]
    nodeDMX -->|DMX-Kabel| bridge["Ape Labs CONNECT"]
    app["Ape Labs App"] -->|Bluetooth LE| bridge
    beats -->|Bluetooth LE · Gruppensteuerung| bridge
    beats -.->|Bluetooth LE · DMX 1–96 · Gruppe 1| bridge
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

Der [Bluetooth-Proof-of-Concept](blutooth/README.md) dokumentiert
Geräteerkennung, Schnittstellen, Paketformate und Messwerte. Für den
Patchabgleich reicht die Verbindung ohne Lichtfreigabe. Die zuverlässige
Einzelsteuerung über mehrere Gruppen bleibt offen.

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
   Die fünf vertikalen Regler senden bei Änderung direkt. RGBW und
   Dimmer werden je Gruppe in Prozent angezeigt. Die erste Bewegung
   nach Freigabe, Wechsel der zuletzt angesteuerten Gruppe oder Abdunkeln
   setzt Strobo, Musikmodus und Geschwindigkeit auf null und sendet
   Dimmer und RGBW. Die fünf BLE-Schreibvorgänge benötigen bei mindestens
   200 ms Abstand rund 0,8 Sekunden oder länger. Danach werden nur
   geänderte Werte gesendet. Beim Ziehen zählt jeweils der letzte Stand.
   **Blackout** setzt den Dimmer der gewählten Gruppe auf 0 %.
   Die BLE-Bestätigung belegt den Schreibvorgang. Die Reaktion an den
   Leuchten separat prüfen.
5. Alternativ **BLE-DMX starten** für die Einzelsteuerung der zwölf
   Positionen in Gruppe 1 ohne Pairing-Netz. Der Start sendet Nullwerte.
   [Patch und Messverfahren](../dmx/README.md#einzelsteuerung-in-ape-lights)
6. Beim Trennen, Verbindungsverlust oder Schließen des steuernden Tabs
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
Meldungen von sechs ApeCoins in Gruppe 1. Der Nutzer bestätigte die Wirkung von
**Blinken**, der kombinierten Standlichtfolge und der direkten Reglersteuerung.
Die Befehle stammen aus ApeLabsConfigApplier und LightRepository.
Die Reihenfolge des Standlichttests ist eine eigene Testfolge.
Für die Identifikation senden wir einmal `48 64 <ID in 3 Bytes, Little Endian>`.
Eine Einzelsteuerung der Farbe ist damit noch nicht belegt.

### Einzeladressierung per UID

**Stand 12. Dezember 2026.** Zwei ApeCoins der Gruppe 1 lassen sich
einzeln identifizieren. Für unterschiedliche RGBW-Werte oder Helligkeiten
über BLE fehlt ein bestätigter Befehl. Die App 2.8.3 enthält die Namen
`UidReceiver` und `AdjustmentCommand.rgb`. Daraus allein lässt sich keine
Kombination der beiden ableiten.

| Ebene | Adressierung | Befund |
| --- | --- | --- |
| BLE, Blinken | `48 64 <UID-LE24>` | Die drei ID-Bytes stehen an Offset 2–4. |
| Funk, Einstellungen und Identifikation | `msr`, Offset 8–10 für UID, Offset 11 gleich `04` | Zieltyp für ein einzelnes Gerät. |
| BLE, Lichtwerte | `44 44 <Gruppenmaske> …` | Die Firmware wertet vier Gruppenbits aus. |
| Funk, Lichtwerte | `apS`, untere vier Bits an Offset 9 | Der untersuchte Empfänger vergleicht den Wert plus eins mit seiner Gruppe. |

Alle Offsets zählen ab null. Die Funkformate wurden statisch aus den
mitgelieferten Firmwarepaketen abgeleitet. Das Feld für die UID im
Einstellungspaket überschneidet sich mit der Gruppenangabe im Lichtpaket.
Ein Austausch der Zielbytes würde das Lichtpaket verfälschen.

Ein lokaler Vergleich mit den synthetischen IDs 1 und 2 ergab unterschiedliche
Blinkbefehle und bei identischer Gruppe und Farbe identische Standlichtbefehle.
Diese Prüfung betrifft den TypeScript-Encoder. Auf CONNECT 3.8.4 wurde kein
experimenteller UID-Farbbefehl gesendet. Zwei unabhängige Farben gelangen über [DMX über BLE](../dmx/README.md#dmx-über-ble)
mit getrennten Startadressen an die Leuchten. Die UID dient dabei nicht zur Auswahl der Leuchte.

**Quellen für die statische Prüfung** aus der installierten App 2.8.3
(SHA-256 der ZIP-Dateien, Offsets im jeweiligen entpackten Binärabbild)

- `app_dfu_package_wapp_3.8.2.zip`, `WappApp.bin` bei `0x588A`, `0x3BCA`,
  `0x4CBC` und `0x2AA8`. SHA-256 `463b442306ddc0d93c40d046181aac2d51aeae5e2a4e44272cde7afd19c467a4`.
- `app_dfu_package_single_pixel_light_7.3.0.zip`, `zephyr.bin` bei `0x7E46`,
  `0x8A50`, `0x924C` und `0x1F66E`. SHA-256 `90b3831854edb14c2b90402b0f9221b37f8733aa685a801443dc3c041e251bce`.
  Dieses Vergleichsabbild ist kein Nachweis der auf den ApeCoins installierten Firmware.

### Geräte am CONNECT

Die dritte Karte zeigt die Geräte, die der verbundene CONNECT innerhalb
der letzten 35 Sekunden gemeldet hat. Dazu genügt die BLE-Verbindung bei
gesperrter Lichtausgabe. Der CONNECT selbst zählt nicht mit. Die Liste
wird beim Trennen geleert. Ausbleibende Meldungen lassen offen, welche
Geräte im CONNECT gespeichert sind.

Die Meldungen `0x52` und `0x53` liefern Typ und eine 24-Bit-Geräte-ID.
Die Karte sortiert nach DMX-Startadresse und bei Gleichstand nach ID.
Geräte ohne bekannte Startadresse stehen am Ende. Unbekannte Typen erscheinen mit ihrem Typcode, fehlende
Werte als Strich. Grundlage sind
[LightRepository](https://archive.softwareheritage.org/browse/content/sha1_git:c0083b6cb69e6e26cd95f90473e7b97515425ff6/)
und [Devices](https://archive.softwareheritage.org/browse/content/sha1_git:7557c3de077305886b58aa8d66727e523c5aa827/)
aus dem archivierten Stand vom 13. März 2024.

Die DMX-Auswertung beruht auf einer lokalen Beobachtung am 12. Dezember
2026 mit CONNECT 3.8.4. Bei sechs ApeCoins meldeten 20-Byte-Pakete
(`53 A0`, Offset 16 gleich 6, Offset 18 gleich 0 oder 2) an Offset 17
stabil 0, 8, 16, 24, 32 und 40. Als nullbasierte Kanalnummern ergeben
sich die Startadressen 1, 9, 17, 25, 33 und 41 passend zum
[8-Kanal-Patch](../dmx/README.md). Der Nutzer hat alle sechs Adressen bestätigt. Höhere Adressbits und weitere Paketformate sind ungeklärt.
