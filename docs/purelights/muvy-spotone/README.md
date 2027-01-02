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

## Startposition senkrecht nach oben

Für einen Start mit senkrechtem Lichtkegel gilt **Tilt +90° gegenüber der
Waagerechten**. Das ist der Zielwinkel im Raum. Der dazugehörige
16-Bit-DMX-Wert wird am montierten Gerät ermittelt, da Einbaulage, die
Achsrichtung und die tatsächliche Kanalbelegung die Zuordnung bestimmen.

Für die beiden aufrecht montierten Testgeräte wurde die mittige Ausrichtung
mit senkrechtem Lichtkegel vor Ort in StageLight bestätigt. Eine Messung am
Art-Net-Messeingang ergab bei sechs Frames dieselben Werte pro Spot.

| Fixture | Pan grob / fein | Tilt grob / fein | Pan (16 Bit) | Tilt (16 Bit) |
| --- | --- | --- | ---: | ---: |
| MH1 | `0 / 0` | `128 / 0` | 0 | 32768 |
| MH2 | `0 / 0` | `128 / 0` | 0 | 32768 |

Diese Kalibrierwerte gelten für die geprüfte Montage. Nach der ausdrücklichen
Übernahme in den aktiven DMX-Patch wurde der Start mit geschlossenem Dimmer
am Art-Net-Messeingang für beide Spots bestätigt.

Richte den Spot mit geschlossenem Dimmer senkrecht nach oben aus und lies die
Pan- und Tilt-Kanalwerte ab. Trage beide Achsen unter **Feste Ausrichtung**
in **Fixtures** ein und übernimm den Entwurf ausdrücklich in **Rigs**.
Beim Einschalten der Art-Net-Ausgabe verwendet ProDJ Beats die zuletzt
übernommene Ausrichtung. Sie gilt auch für die anschließende Lichtautomatik.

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

Für fest ausgerichtete Spots ohne Tilt-Ziel übersetzt die Lichtautomatik die aktuelle Lichtfarbe in eine feste Position
des Farbrads und glättet die automatische Intensität am Dimmer. Eine volle
Rampe dauert rund 0,5 Sekunden beim Aufblenden und 0,9 Sekunden beim
Abblenden. Kurze Lichtimpulse schlagen dadurch weniger stark durch. Im Refrain und Drop
kommt ein festes Gobo hinzu. Die Lighting-Vorschau
zeigt den Lichtkegel mit der gesendeten Farbe, Dimmerstufe und dem Gobo-Status.
Die schematische Ansicht zeigt Pan seitlich und Tilt in der Höhe, bezogen auf
die gespeicherte Ausrichtung. Bei geschlossenem Dimmer bleibt der
Ausrichtungspunkt sichtbar. Die Markierungen unten (Pan) und links (Tilt)
folgen der Position auch bei dunklen Fahrten. Die Grafik hebt schwache
Lichtkegel zur besseren Sichtbarkeit an. Der Prozentwert zeigt den Dimmerwert. Lichtkegel und Gobo erscheinen bei Lichtausgabe.
Blackout und Abschalten der Ausgabe setzen die Dimmer sofort auf null.
Die Bewegungsautomatik wird zurückgesetzt und die Startposition ausgegeben. Änderungen an der übernommenen Adresse, am Universum oder
an der festen Ausrichtung eines Spots erfordern ausgeschaltetes **DMX Control**.
Das 12-Kanal-Profil bleibt im Rig-Entwurf verfügbar. Die Kanalbelegung und
Ausrichtung müssen an den montierten Geräten geprüft werden.

### Zusammenspiel mit den Traversen

Bei fest ausgerichteten Spots ohne Tilt-Ziel bestimmt der Mittelwert der vier höchsten Dimmerwerte (je einer pro
Traverse) die Helligkeit beider Köpfe, skaliert auf maximal 35 % vor dem Master.
Die Farbe folgt weiter der zugeordneten Lichtquelle. Bei konfiguriertem
unterem Tilt-Ziel bleibt der Dimmer in der Startposition auch im manuellen
Betrieb geschlossen. Zum Beginn einer Fahrt dimmt die Automatik die Traversen in einer
Sekunde auf 15 % der laufenden Helligkeit. Erst danach beginnt die Bewegung. Die Lichtkegel blenden während
der ersten und letzten Sekunde des sichtbaren Schwenks sanft ein und aus.
Die gedimmten RGBW-Muster laufen auch beim Positionieren weiter. Nach der
Rückkehr zur Startposition gehen sie in einer Sekunde auf ihren regulären Pegel.
Blackout bleibt vorrangig.

Alle beweglichen Köpfe fahren zeitgleich auf derselben Achse. Bei zwei
gemeinsam verfügbaren Achsen wählen Refrains, Strophen, Grooves, Pre-Chorus
und Aufbau jeweils die andere Achse als bei der letzten Fahrt, anfangs Tilt.
Drops nutzen Tilt, Bridges und Instrumentalpassagen Pan.
Strophen und Grooves warten auf den zweiten erkannten Taktanfang, die übrigen
genannten Abschnitte auf den ersten verfügbaren Taktanfang. Im selben
Abschnitt kann nach vier Takten Pause eine weitere Fahrt starten.
Fehlt bei einem Kopf ein Ziel, nutzt die Gruppe die gemeinsam kalibrierte
Achse. Ohne gemeinsame Achse entfällt die Fahrt. Ein neuer Abschnitt
unterbricht eine laufende Fahrt nicht.

### Vertikale Fahrt

Trage in **Fixtures** bei **Unteres Tilt-Ziel** den gemessenen 16-Bit-Wert der
unteren Stellung ein. Für die kalibrierten Testgeräte beginnt die Fahrt bei
`32768` und reicht bis `0`. Der gesamte Schwenkweg muss im vorgesehenen
Bereich liegen. Ohne unteres Ziel bleibt der Spot fest ausgerichtet.

Die Köpfe fahren in acht Sekunden abwärts und
in acht Sekunden zurück. Pan bleibt fest. Beide Spots verwenden synchron
die Grund- und Akzentfarbe von B1 und B2 zum Fahrtbeginn. Bei Weiß oder
identischen Filtern ergänzen Blau und Cyan die Palette. Die festen Gobo-Werte
wechseln alle vier Sekunden (12 → 20 → 28 → 12). Bei jedem Wechsel blenden
die Köpfe in 300 ms ab, bleiben 200 ms dunkel und blenden in 300 ms wieder
auf. Der Dimmer erreicht höchstens 35 % vor dem Master. Die Tilt-Bewegung
läuft durch. Die tatsächlichen Gobomotive sind am Gerät zu prüfen.

### Seitliche Fahrt mit Gobowechsel

Speichere unter **Fixtures → Seitliches Pan-Ziel** den gemessenen
16-Bit-DMX-Wert je Spot. Prüfe bei der Montage den gesamten Schwenkweg. Bei senkrechter Parkstellung trage unter
**Tilt bei seitlicher Fahrt** zusätzlich den geprüften Tilt-Wert ein, der den
Kegel nach vorne richtet. Ohne diesen Eintrag gilt der Start-Tilt. Die Fahrt wird nach
der ausdrücklichen Übernahme in **Rigs** für die jeweiligen Spots verfügbar.

Bei einer Pan-Fahrt bewegen sich die Köpfe in acht Sekunden
seitwärts und in acht Sekunden zurück. Davor und danach stehen je vier
Sekunden für die Tilt-Positionierung mit geschlossenem Dimmer zur Verfügung.
Während der seitlichen Bewegung bleibt Tilt auf dem eingetragenen Wert.
Farbwechsel und Dimmerverlauf entsprechen der Tilt-Fahrt.
Alle vier Sekunden wechselt Kanal 6 zwischen festen Gobowerten
(`12 → 20 → 28 → 12`). Die konkreten Projektionen sind am montierten Gerät
zu prüfen. Die
Lichtvorschau zeigt die ausgegebenen Pan-, Tilt- und Gobo-Werte.
