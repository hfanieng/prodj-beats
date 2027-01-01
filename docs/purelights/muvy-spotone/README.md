# PURElight MUVY SpotOne

Der MUVY SpotOne (MUSIC STORE-Artikelnummer `LIG0016704-000`) ist ein
Moving-Head-Spot mit Farb- und Goborad, manuellem Fokus und 3-poligem DMX.
Pan reicht bis 540°, Tilt bis 230°. [Produktseite von MUSIC STORE](https://www.musicstore.com/en_OT/EUR/PURElight-MUVY-SpotOne-35W-LED/art-LIG0016704-000)

## Profil auswählen

Für Geräte, die unter **CHND** als größten Modus **11CH** anbieten, wähle
in **Fixtures** das Profil **PURElight MUVY SpotOne · 11 Kanäle**.
Die DMX-Startadresse stellst du am Gerät unter **ADDR** ein und trägst
sie im Katalog ein. Jedes Fixture belegt elf aufeinanderfolgende
Adressen. Die höchste Startadresse ist **502**.
[Menü im Handbuch für 9/11 Kanäle](https://www.manualslib.com/manual/1916522/Purelight-Muvy-Spotone.html?page=29)

Das separate Profil **12 Kanäle (05/2022)** setzt **CHnd → 12CH** voraus.
Es belegt zwölf Adressen und erlaubt Startadressen bis **501**. In dieser
Fassung steuert Kanal 11 Automatik und Reset. Kanal 12 ist unbelegt.
[Handbuch 05/2022, Seite 28](https://www.manualslib.de/manual/1438278/Purelight-Muvy-Spotone.html?page=28) ·
[Seite 29](https://www.manualslib.de/manual/1438278/Purelight-Muvy-Spotone.html?page=29)

## DMX-Belegung für 11CH

| Kanal | Funktion | Werte |
| --- | --- | --- |
| 1 | Pan grob | 0–255 für bis zu 540° |
| 2 | Pan fein | 0–255 |
| 3 | Tilt grob | 0–255 für bis zu 230° |
| 4 | Tilt fein | 0–255 |
| 5 | Farbrad | Statische und geteilte Farben, danach Rotation |
| 6 | Goborad | 0–63 feste Gobos, 64–127 Gobo-Effekt, 128–255 Rotation |
| 7 | Stroboskop | Geschwindigkeit |
| 8 | Dimmer | 0–255 für 0–100 % |
| 9 | Pan-/Tilt-Geschwindigkeit | 0–255 |
| 10 | Automatik- und Musikprogramme | Programmauswahl |
| 11 | Reset | 250–255 für etwa fünf Sekunden |

Die Reihenfolge der Pan-/Tilt-Kanäle und die Farbradwerte im TypeScript-Profil
folgen einem Gerätetest im Pioneer-DJ-Forum. AtlaBase meldete anschließend
eine Aktualisierung des rekordbox-Profils. Das ältere Handbuch führt Pan und
Tilt auf Kanal 1 und 2 und die Feinwerte auf 3 und 4. Für den praktischen Test
sind daher insbesondere die Kanäle 2 und 3 sowie die Farbradgrenzen zu prüfen.
[Handbuch für 9/11 Kanäle](https://www.manualslib.de/manual/630435/Purelight-Muvy-Spotone.html?page=9) ·
[Gerätetest und AtlaBase-Rückmeldung](https://forums.pioneerdj.com/hc/en-us/community/posts/360068306551-PURElight-MUVY-SpotOne)

Beide Profile sind im [Fixture-Katalog](../../../src/domain/fixture-catalog.ts)
registriert. Die [Kanaldaten](../../../src/domain/purelight-muvy-spotone.ts)
stehen in TypeScript. Beide Profile lassen sich in Rigs per Ziehgriff auf
eine Lichtposition platzieren und im Entwurf speichern. Die Adressprüfung
berücksichtigt die elf beziehungsweise zwölf Kanäle.

## Live-Ausgabe im 11-Kanal-Modus

1. Richte jeden montierten Spot bei geschlossenem Dimmer auf seinen Zielbereich
   aus. Für Back-Licht liegt der Spot hinter dem beleuchteten Bereich. Prüfe
   mit dem Lichtpult am Gerät, welche DMX-Werte diese Ausrichtung ergeben.
   Für jede Achse ist der 16-Bit-Wert `Grobwert × 256 + Feinwert`.
2. Trage unter **Fixtures** Universum, Startadresse und die geprüften Pan- und
   Tilt-Werte ein. Die Werte hängen von Montage sowie **rPAN** und **rTIL** ab.
3. Schalte **DMX Control** aus, platziere den Spot in **Rigs** und wähle
   **Für DMX übernehmen**. Aktiviere **Blackout** vor dem Einschalten des
   Art-Net-Ziels in **Connections**. Gib den Dimmer frei, sobald beide Spots
   stillstehen und auf ihren Zielbereich ausgerichtet sind.

Die Lichtautomatik übersetzt die aktuelle Lichtfarbe in eine feste Position
des Farbrads und glättet die automatische Intensität am Dimmer. Eine volle
Rampe dauert rund 0,5 Sekunden beim Aufblenden und 0,9 Sekunden beim
Abblenden. Kurze Lichtimpulse schlagen dadurch weniger stark durch. Im Refrain und Drop
kommt ein festes Gobo hinzu. Pan und Tilt bleiben fest. Die Lighting-Vorschau
zeigt den Lichtkegel mit der gesendeten Farbe, Dimmerstufe und dem Gobo-Status.
Die Darstellung des Gobos ist schematisch.
Blackout und Abschalten der Ausgabe behalten Pan und Tilt bei und setzen den
Dimmer auf null. Änderungen an der übernommenen Adresse, am Universum oder
an der festen Ausrichtung eines Spots erfordern ausgeschaltetes **DMX Control**.
Das 12-Kanal-Profil bleibt im Rig-Entwurf verfügbar. Die Kanalbelegung und
Ausrichtung müssen an den montierten Geräten geprüft werden.
