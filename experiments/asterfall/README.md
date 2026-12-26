# Asterfall · Vier Winde

**Was braucht ein Agent, um eine außergewöhnliche Minecraft-Map zu bauen?** Für diesen Praxistest entstand eine eigene BedWars-Arena für vier Zweierteams. Sie stellt Tickbridge vor drei Aufgaben. Die Werkzeuge müssen präzise bauen, einen Entwurf aus Spielerhöhe beurteilbar machen und eine Partie mit acht gleichzeitigen Clients zuverlässig beobachten.

[Zum Befundbericht](BEFUNDE.md) · [Spielen](SPIELEN.md) · [Versuche wiederholen](REPLAY.md) · [Versuchsplan](PROTOKOLL.md) · [Messdaten](evidence/study.json)

![Die vier Häfen und vier Koi-Inseln um ein schwebendes Observatorium](media/arena.webp)

*Darstellung aus den auf Paper gesetzten und über Tickbridge zurückgelesenen Blockzuständen. Eigenes Licht, angenäherte Materialien und Geometrie. Keine Aufnahme aus einem grafischen Minecraft-Client.*

| Außenmaß | Inseln | Blöcke | Materialarten | Vollständige Zustände | Abweichungen |
| --- | ---: | ---: | ---: | ---: | ---: |
| 181 × 79 × 181 | 9 | 82.088 | 140 | 207 | 0 von 2.588.119 Zellen |

## Was beim Bauen auffiel

**Eine genaue Kopie kann beim Spielen zerfallen.** In der ersten überarbeiteten Karte entsprach jede der 2.588.119 Zellen dem Entwurf. Trotzdem fielen beim ganz normalen Setzen und Abbauen von Wolle eine Blume und eine Laterne ab. Die Prüfung aller Befestigungen fand 40 ungeeignete Stellen. Ich habe dafür 44 Blockzustände geändert und die beiden Aktionen wiederholt. Beide Stellen blieben intakt.

Auch die Reihenfolge zählt. Bei derselben korrigierten Karte gab es zunächst in 11 von 27 Bauphasen ungestützte Blöcke. Mit einer nach den nötigen Stützen sortierten Platzierung waren es **0 von 27**. Beide Verfahren brauchten 108 Aufrufe im Bauablauf. Der [Befundbericht](BEFUNDE.md) zeigt den Versuchsaufwand separat.

Vom roten Startplatz aus kennt der Agent alle 32.585 Zellen seines Ausschnitts. Der native Blick nach Süden verfehlt trotzdem das Observatorium. Die erste unbekannte Information ist in diesem Fall **das Ende des erfassten Raums**.

| Gleicher Blick aus einem Ausschnitt | Gleicher Blick über alle Inseln |
| --- | --- |
| ![Nur das nahe Tor und das Bett, dahinter leere Fläche](media/near.png) | ![Observatorium und Gegenhafen hinter dem Bett](media/all.png) |
| Kein Treffer im Bildzentrum | Kupfergitter im Gegenhafen bei `0 97 80` |

In der umfassenden Ansicht kommen **17.129 Bildpunkte** mit sichtbaren Oberflächen hinzu. Alle 111.737 vorher sichtbaren Oberflächenpixel bleiben gleich. Ein Agent könnte aufgrund der linken Ansicht ein gut platziertes Bauwerk versetzen. Deshalb gehört zur Kamera auch eine Aussage über Reichweite, ungewisse Bereiche und die sichtbaren Teile eines Entwurfs.

## Der Entwurf

| Hafen | Koi | Observatorium |
| --- | --- | --- |
| ![Hafen mit farbigem Baum, Segel und Markt](media/port.webp) | ![Koi mit gebogenem Rumpf und durchbrochenen Flossen](media/koi.webp) | ![Gestufte Rotunde mit kupfernem Himmelsmodell](media/sun.webp) |
| Eine offene Achse führt durch den Markt zum Bett. Wappen, Laub und Segel unterscheiden die vier Mannschaften. | Die wechselnde Stärke des Rumpfs und gegeneinander geneigte Flossen geben der Nebenroute eine Blickrichtung. | Hinter den vier Treppen liegt der erhöhte Umgang. Auf Laufhöhe bleiben beide Querungen frei. |

Die Häfen und Koi sind um 90 Grad gedreht. Die Bauform bleibt gleich, die Materialbelegung unterscheidet sich. Das hält die Laufwege gleich lang, ohne die Himmelsrichtungen unkenntlich zu machen. Das Bodenmodell ermittelt für jeden Hafen 24 fehlende Brückenblöcke bis zur Mitte und 26 bis zu einem benachbarten Koi. In der Achterpartie wurden vier direkte und vier seitliche Brücken tatsächlich gebaut und begangen.

## Was belegt ist

- **Bau und Rücklesung mit dem unveränderten Rust-Release.** Der erste Torbogen entstand in `mc_model`. Für organische Formen und Wiederverwendung wurde ein lokaler Geometriegenerator nötig. Alle 27 Kacheln der Endfassung wurden durch `mc_construct` in einer leeren Laborwelt gesetzt. Die Werkzeuge prüften den Zustand vor und nach einem Neustart. Zwei neue Leser erfassten anschließend auch die Luft zwischen den Inseln.
- **Vorlagen in Rust und JavaScript.** Bei einer JS-Kopie verschob sich das Tor trotz gleicher Zielkoordinate um sechs Blöcke nach Osten und zwei nach Süden. Nach der Ankerkorrektur stimmten alle acht Dreh- und Spiegelvarianten. Vier tatsächlich gebaute Tore kosteten im regulären Rust-Ablauf 14.011 Vergleichstoken, über JS und Rust 7.865 und im getrennten Rust-Vorlagenversuch 3.719. Alle drei Plätze hatten nach dem Bau dieselbe Prüfsumme.
- **Sparsamkeit beim Gesamtbau.** Die Vorlagen konnten dieselbe Karte aus zwölf statt 27 freigegebenen Dateien bauen. Die beste getestete Reihenfolge brauchte mit Anfahrten 105 statt 117 Aufrufe. Der Kontextverbrauch stieg dabei von 23.461 auf 26.273 Vergleichstoken. Beim naheliegenden Aufbau Hafen für Hafen musste der Agent zwölf verdrängte Referenzen nachladen.
- **Umgestaltung mit einem Baukonto.** Für 3.051 Änderungen sank der Aufwand im Prototyp von 77 auf 35 Aufrufe und von 144.445 auf 6.805 Vergleichstoken. Dazu kamen 6.075 Bytes lokal vorbereiteter Geometrie. Die Dauer blieb bei rund sieben Sekunden. Beim Wiederverbinden nach fünf Teilaufträgen erkannte der Agent einen fremden Block und stoppte. Erst nachdem der zweite Spieler ihn entfernt hatte, beendete der Agent die letzten zwei Teilaufträge.
- **Zielen an den Tresen.** 20 geöffnete Menüs ließen acht korrekte Seiten und zwölf falsche gleich erfolgreich aussehen. Der neue Zielversuch prüfte die erreichbare Fläche. Bei 24 Klicks stimmten Seite und Trefferpunkt mit dem unabhängigen Serverstrahl überein. Vier verdeckte Ziele erforderten jeweils einen zweiten Anlauf zur Vorderseite.
- **Spieltest mit experimentellem Client.** Der Release brach beim Brückenbau ab. Nach Korrekturen in einer getrennten Testkopie machten acht Clients 300 serverbestätigte Brückenschritte. Vier Betten fielen und sieben Spieler schieden aus. Eine abschließende Rücklesung mit dem unveränderten Client bestätigte alle 82.088 ursprünglichen Blöcke und 2.506.031 freien Zellen.
- **Eigenständiges Plugin.** Die Spielversion kann die gleiche Arena auf einer frischen dedizierten Paper-Instanz selbst aufbauen. Der Start ohne Tickbridge-Hilfsplugins, eine Zweierpartie mit Aufgabe, Rücksetzung und Neustart wurden separat geprüft.

Die Spieltests laufen mit echten Protokollverbindungen und vorgegebenen Handlungen. Menschliche Spielbalance, grafische Darstellung und realistischer Rückstoß bleiben offene Abnahmen. Die [Prioritäten und Gegenversuche](BEFUNDE.md) zeigen, wo diese Grenzen die Arbeit eines Agenten verändern.

## Einstieg

Das lokal erzeugte Verzeichnis `dist/` enthält `Asterfall.html` zum Erkunden, `Asterfall-Spielpaket.zip` für eine eigene Testinstanz, `Asterfall-26.3.schem` für den Editor und `Asterfall.png` als große Gesamtansicht. Die Ausgaben lassen sich über die [Reproduktion](REPLAY.md) erstellen. Die interaktive Karte läuft offline. Sie ist für den Spielbetrieb entbehrlich.

Die Spielkarte trägt die Version 1.0.2. In [den Messdaten](evidence/study.json) stehen ihre Prüfsummen unter `arena.playable`. Der Kamera- und Revisionsvergleich verwendet den früheren Entwurf B. Gleich gebliebene Maße und Blockzahlen reichen zur Identifikation nicht aus.

Die Messungen im Repository kannst du ohne Server aus dem Projektstamm nachrechnen.

```sh
node experiments/asterfall/check.mjs
```

| Bereich | Einstieg in den Quellcode |
| --- | --- |
| Komposition und Materialien | [Karte](map.mjs), [Tor](arch.mjs), [Häfen](port.mjs), [Felsen und Bäume](islands.mjs), [Koi](koi.mjs), [Observatorium](orrery.mjs), [Teamvarianten](livery.mjs) |
| Reale MCP-Aufrufe und Nachweise | [Recorder](mcp.mjs), [Bau](build.mjs), [Rücklesung](atlas.mjs), [Ebenenwechsel](layers.mjs), [Achterpartie](eight.mjs), [Kampf](siege.mjs), [Dauertest](endurance.mjs) |
| Spielpaket | [Ablauf](game/Asterfall.java), [Baugrenzen](game/Arena.java), [Regeln](game/Rules.java), [Handel](game/Market.java), [Anzeigen](game/Signals.java) |
| Drehungen und Vorlagen | [Torbogen im Vergleich](copy.mjs), [Kollisionsprüfung](prototypes/orientation.mjs), [Vorlagen](prototypes/template.patch), [Bauvarianten](prototypes/instances.mjs), [Reihenfolge der Hafenarbeiten](prototypes/schedule.mjs) |
| Stabilität beim Bauen | [Serverprüfung](supports.mjs), [Nachbarwirkung](updates.mjs), [Stützregeln](prototypes/support.mjs), [Reihenfolge](prototypes/sequence.mjs) |
| Kameras und Entwicklungsansätze | [Kamerasuche](visual/orbit.mjs), [Bildvergleich](visual/fusion.mjs), [Materialwahl](prototypes/palette.mjs), [tatsächliche Revision](prototypes/revise.mjs), [Trefferflächen](counter.mjs), [isolierte Patches](prototypes/) |
