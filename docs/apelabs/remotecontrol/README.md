# Ape Labs Remote Control

## Kommunikationsaufbau

Wir verwenden die Funkfernbedienungen für die manuelle Steuerung der
ApeCoins und weiterer Ape-Labs-Leuchten. Jede Fernbedienung sendet ihre
Befehle direkt per Ape Labs Funk an die Leuchten. Dieser Weg funktioniert
auch ohne [CONNECT](../connect/README.md), Hersteller-App und ProDJ Beats.

```mermaid
flowchart LR
    remote["Ape Labs Remote Control"] -->|Ape Labs Funk| coins["ApeCoins"]
    remote -->|Ape Labs Funk| fixtures["Weitere Ape Labs Leuchten"]
```

Leuchten leiten empfangene Fernbedienungsbefehle automatisch an weitere
Leuchten in Funkreichweite weiter. Dadurch kann sich die Reichweite erhöhen.
Einzelne Leuchten können dabei zeitversetzt reagieren.

## Gruppen und Bedienung

Mit der Gruppentaste wählt man eine der vier Gruppen aus. Die zugehörige
LED leuchtet kurz auf. Wer die Taste etwa zwei Sekunden gedrückt hält,
wählt alle vier Gruppen gleichzeitig aus.

Für die ausgewählten Leuchten lassen sich Helligkeit, Farbpresets und
Überblendzeiten ändern sowie Blackout, Strobo und MusikMode bedienen.
Die Auswahl erfolgt über die Funkgruppe. Die individuellen DMX-Startadressen
spielen bei der Bedienung per Fernbedienung keine Rolle.

## Mehrere Fernbedienungen

Im Auslieferungszustand reagieren Leuchten auf jede Ape-Labs-Fernbedienung
mit passender Gruppenauswahl. Bei aktivem Pairing müssen die Fernbedienungen
zum Pairing-Netz der Leuchten gehören. Weitere Fernbedienungen lassen sich
im Servicemodus in dasselbe Netz aufnehmen. Eine gekoppelte Fernbedienung
kann auch ungekoppelte Leuchten steuern.

Quelle: [Ape Labs · ApeCoin-Handbuch – Fernbedienung, Gruppen und Pairing](https://apelabs.com/en/manual/apecoin/control.html)
