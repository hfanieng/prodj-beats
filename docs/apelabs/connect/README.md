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

Ein separater CoreBluetooth-Testclient hat bei laufender Hersteller-App
direkt vom CONNECT eine Benachrichtigung mit 20 Byte empfangen. Offen ist,
ob sich bei geschlossener App zwei ApeCoins derselben Gruppe unabhängig
dimmen und färben lassen und welche Aktualisierungsrate für flüssige
Überblendungen erreichbar ist.
