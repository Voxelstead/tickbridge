# Asterfall · Befunde aus dem Bau- und Spieltest

**Die größte Lücke liegt zwischen dem Setzen eines Blocks und der nächsten Gestaltungsentscheidung.** Tickbridge konnte die vollständige Karte zellgenau setzen. Trotzdem fielen zwei Dekorationen bei ganz gewöhnlichen Spielhandlungen ab. Für einen Wechsel zwischen zwei Entwürfen mit der veröffentlichten Version musste ich den Änderungsumfang vor dem ersten Bau kennen und sieben Spielerkonten für die Rücknahme reservieren. Den Blick über die gesamte Arena habe ich zunächst außerhalb des Werkzeugs rekonstruiert. Ein Agent sollte nach einer Sichtprüfung entscheiden können, was er umgestaltet. Diese Reihenfolge entscheidet über die Brauchbarkeit als Entwurfswerkzeug.

[Übersicht](README.md) · [Versuchsaufbau](PROTOKOLL.md) · [Wiederholung](REPLAY.md) · [Kennzahlen](evidence/study.json) · [Einzelmessungen](evidence/pairs.json)

[Prüfstand](#protokoll) · [Gestaltung](#gestalten) · [Vorlagen im Gesamtbau](#gesamtbau) · [Achterpartie](#runde) · [Nächste Schritte](#auftrag) · [Messmethode](#statistik)

## Entscheidungen für Tickbridge

| Rang | Nächste Änderung | Begründung aus der Arena | Abnahmekriterium |
| --- | --- | --- | --- |
| P0.1 | [Versionsgebundene Bewegungs- und Inventardecoder absichern](#decoder) | Zwei Abbrüche an derselben Stelle und ein fälschlich ungültiges Spielerinventar | Leeren, Kaufen und Überqueren mit acht Clients. Keine verlorenen Marker oder falsch bestätigten Inventare. Falsche Formate werden weiterhin abgelehnt. |
| P0.2 | [Mehrteilige, zustandsgeprüfte Revisionen](#revision) | 3.051 Änderungen gelangen nur mit vorgeplanten Aussparungen. Eine achte neue Aufnahme verdrängte die letzte Rücknahme. | Eine Person wechselt A → B → A. Auch nach Ansichtswechseln und Neuverbindung stimmen die vollständigen Zustände. Fremde Änderungen verhindern betroffene Schreibvorgänge. |
| P0.3 | [Nachbarn, Stützrichtung und Baureihenfolge prüfen](#halt) | 40 ungeeignete Befestigungen bei null Abweichungen. Zwei gezielte Bauaktionen beschädigten die Karte. | Alle gefährdeten Punkte lokalisieren. Korrekte Stützen in späteren Paketen berücksichtigen. Nachbaränderungen und Wiederherstellung im Spiel prüfen. |
| P1.1 | [Erfassungsgrenze und Sichtbarkeit im Kamerawerkzeug](#kamera) | Im Blick durch das Tor fehlte der Kartenmittelpunkt. Vollbild und Gegenprobe fanden 17.129 zusätzliche Oberflächenpixel. | Ausgeladene Zelle, Strahl ohne Treffer im Ausschnitt, bekannter Treffer und simulierte Szene bleiben unterscheidbar. Identische Eingabe liefert dasselbe Bild und dieselben Messwerte. |
| P1.2 | [Aus Blockformen begehbare Flächen ableiten](#treppe) | Treppe an allen vier Seiten unpassierbar, Kontrollaufbauten mit Voll- und Halbstufen funktionierten | Vier Auf- und Abstiege mit bestätigten Serverpositionen und ohne Korrektur. Kollisionsfälle und unbekannte Nachbarn müssen abbrechen. |
| P1.3 | [Ereignisse, Wirkungen und mehrere Beobachter verknüpfen](#wirkung) | Bauherr und zweiter Client widersprachen sich. 16 Angriffe hatten keinen direkten Wirkungsnachweis. | Jede Aussage nennt Quelle, Zeitpunkt und Reichweite. Ein bereits wahrer Zustand, ein versendetes Paket und ein im selben Tick auftretendes Ereignis reichen jeweils allein nicht. |
| P1.4 | [Sichtlinie und Trefferpunkt vor dem Interagieren prüfen](#zielen) | 20 Menüs gingen auf, aber nur acht gemeldete Seiten entsprachen dem Blick | Sichtbare Seite und lokaler Trefferpunkt stimmen mit dem Serverstrahl überein. Keine Aktion auf verdeckte oder unbekannte Ziele. |
| P1.5 | [Bauteile referenzieren und lokal abwandeln](#vorlagen) | Der Rust-Release brauchte 122 von 128 Teilen für einen Bogen. Bei JS verschob die Referenz das Tor um sechs und zwei Blöcke. | Drehpunkt erhalten, Vorlagen von Weltaufnahmen trennen und die vier gedrehten Hafenvarianten vollständig zurücklesen. Aufwand pro Variante mitmessen. |
| P2 | [Kürzere Eingaben, bessere Paletten und Materialvorschau](#farbe) | 17.798 Eingabetoken für acht Brücken. Nur 68 der 140 Blockarten hatten einen gemessenen Paletteneintrag. | Gleiche verifizierte Aktionen mit kürzeren Eingaben. Materialgruppen und Seitenflächen sichtbar machen, Farbabweichungen beziffern. |

P0 blockiert eine zuverlässige vollständige Entwicklungsrunde. P1 verändert, wie selbstständig ein Agent gestalten und urteilen kann. P2 spart Arbeit, sobald die Ergebnisse belastbar sind. Für ein reines Kreativwerkzeug würde ich nach der Versionskorrektur Revision und Kameragrenzen gemeinsam ausliefern.

<a id="protokoll"></a>

## 1 · Was tatsächlich durch das MCP lief

Als Ausgangspunkt diente der Rust-Release aus Tickbridge `69c7244` über das MCP-SDK und stdio. Die Instanz lief auf Loopback mit Paper 26.3 Build 277, Protokoll 777 und Java 25. [Der Recorder](mcp.mjs) hat echte `tools/call`-Antworten gezählt. Der Ausgangsstand stellte im Studio-Labor 19 Werkzeuge mit 4.369 Vergleichstoken für `tools/list` bereit.

| Aufgabe | Ausgeführt durch | Grenze der Aussage |
| --- | --- | --- |
| Torbogen, Materialsuche, Vorschau, Export | `mc_model`, `mc_registry`, `mc_survey`, `mc_view`, `mc_schematic` | Der Bogen ist ein nativer MCP-Entwurf. |
| Klippen, Koi, Kupferringe, Dächer, Pflanzen, Drehungen | Eigener lokaler Generator mit dem exportierten Tor als Bauteil | Ein Teil der Entwicklungsarbeit lag im Zusatzcode. Die hier gemessenen MCP-Kosten schließen dessen Erzeugung aus. |
| Vergleich der Vorlagen | [JS und Rust](copy.mjs), [Paper-Formen](prototypes/orientation.mjs), [Vorlagenexperiment](prototypes/instances.mjs) | Getrennte Instanzen und dieselbe Rücklesung. Die Drehungen in der ausgelieferten Karte berechnet der lokale Generator. |
| Reale Welt | `mc_lab`, `mc_scenario`, `mc_survey`, `mc_construct`, `mc_compare`, zweiter Spieler, `mc_snapshot` | Im Studio-Lauf schrieb ausschließlich das freigeschaltete Studio. Das Spiel-Plugin wartete auf die Platzierung. |
| Unabhängige Kontrolle | [AsterProbe](probe/Probe.java), Neustart, zwei neue Leser, 45 Quader | Das Prüfplugin vergleicht komplette Blockzustände am Server mit einem mitgelieferten Sollplan. Das ist ein zweiter Lesepfad mit gemeinsamem Entwurf. Die Rücklesung prüft zusätzlich die Luft. |
| Partie | Native Spieler, `mc_act`, `mc_scenario`, `mc_observe`, `mc_events`, `mc_wait`, `mc_snapshot`, `mc_logs` | Vorab definierte Handlungen in einer lokalen Instanz. Fixe Prüfpositionen dienten der Einrichtung von Bau-, Kamera- und Treppentests. Die acht Brücken wurden im Spiel mit gekaufter Wolle gebaut und zu Fuß überquert. |
| Bildmaterial | Native Kamerabilder und ein eigener [Renderer](visual/light.rs) auf dem verifizierten Export | Beleuchtung, Transparenz, Textur und Kollisionsformen sind angenähert. Für eine grafische Client-Abnahme fehlte ein eingerichteter lizenzierter Client. |

Der **unveränderte Release** hat den Bau, die vollständige Rücklesung und den mehrfachen Entwurfswechsel bestanden. Für die vollständigen Kampfversuche war eine **separate Testversion** nötig. Die Anwendungsdateien des Repositories und die installierte Binärdatei blieben unverändert. [Die Patches](prototypes/) und die SHA-256-Werte der verglichenen Programme stehen getrennt vom Spielpaket bereit.

### Welche Karte ist jeweils gemeint?

| Stand | Geometrie | Verwendung und Kennung in den Messdaten |
| --- | --- | --- |
| A · Erster Entwurf | 81.948 Blöcke | Vergleich der drei Bauwege, erste Rücklesung `atlas1` |
| B · Gestalterische Überarbeitung | 82.088 Blöcke nach 3.051 Änderungen | Kameras, Revisionen, erster vollständiger Spieltest. `final2`, `atlas2` und `siege2` |
| Spielversion 1.0.2 | 82.088 Blöcke mit 44 weiteren Zustandsänderungen | Ausgeliefertes Plugin, Schematic, Titelbild und interaktive Karte. `play1`, `atlas5`, `siege3` und `playproof` |

Die Befestigungen und die Prüfung der Baureihenfolge sind in Abschnitt 6 dokumentiert. [Die Messdaten](evidence/study.json) trennen den Sollplan B unter `arena` von der Spielkarte unter `arena.playable`. Der Zustand nach den tatsächlichen Bau- und Spielhandlungen ist jeweils unter `readback` gesichert. Die vier Prüfsummen `atlas2`, `atlas3`, `atlas4` und `aftergame` beziehen sich auf B.

<a id="gestalten"></a>

## 2 · Formen, Maßstab und Lesbarkeit

### Drei Entwurfsentscheidungen

**Architektur.** Die Häfen teilen sich einen begehbaren Grundriss. Das Bett liegt auf der Achse zwischen der geschützten Schmiede und der Brückenkante. Das Portal rahmt das Observatorium ein. Die Markisen, Bodenstreifen und unterschiedlich gefärbten Wappen dienen der Orientierung. Gegenüber dem ersten Entwurf geben die farbigen Baumkronen und unterschiedlichen Wappen jeder Richtung eine eigene Farbfläche. Ob Spieler sich dadurch schneller orientieren, ist offen. In der zweiten Fassung änderten sich 1.744 Zellen in Baumkronen, 771 im Bereich der Koi, 156 in Segeln, 181 an den Ständen und 199 an den Schmieden. 2.911 Änderungen ersetzten Material und 140 ergänzten die Form.

**Organik.** [Die Koi](koi.mjs) entstehen in einem um 45 Grad gedrehten lokalen Koordinatensystem. Ein veränderlicher elliptischer Querschnitt folgt dem gekrümmten Rücken. Schwanzwurzel, Flossenkanten und Bartfäden werden separat modelliert. [Die Klippen](islands.mjs) sollen aus der Entfernung gerichtete Silhouetten und in der Untersicht eigene Schichtungen ergeben. Eine durchgehende dünne Diagonale aus einem nativen Kontrollentwurf enthielt elf Blöcke und keine einzige flächenverbundene Nachbarschaft. Ein Linienwerkzeug muss zwischen optischer Diagonale und tragender Verbindung unterscheiden. Die Prüfung per Flutfüllung fand im Ergebnis genau neun Inseln, je eine zusammenhängende Komponente pro Baugruppe. Das garantiert weder Eleganz noch physikalische Tragfähigkeit.

**Spielraum.** Vier gedrehte Zugänge verbinden den unteren Umgang mit der Galerie. Wege, Blickachsen und Kollision sind drei verschiedene Fragen. [Der lokale Routentest](routes.mjs) minimiert auf Y 96 zuerst die Zahl neu benötigter Bodenblöcke, danach die Zahl rechtwinkliger Schritte. Er kennt keine Sprünge, Abkürzungen durch Abbau oder Gefechte. Diese Werte sind keine Zeitprognose.

| Ab Start je Hafen | Schritte im Modell | Fehlende Bodenblöcke |
| --- | ---: | ---: |
| Schmiede oder Bedienposition eines Stands | 3 | 0 |
| Bettvorplatz | 11 | 0 |
| Direkter Steg | 26 | 0 |
| Linker und rechter Seitensteg | 29 | 0 |
| Zentrum | 78 | 24 |
| Jeweils benachbarter Koi | 76 | 26 |

Alle vier Hafenformen und alle vier Koi haben nach Rückdrehung dieselbe Belegung. Das ist ein geometrischer Symmetrietest. Blickwinkel, Gegnerdruck, Lesbarkeit von Teamfarben und menschliches Spieltempo sind davon unabhängig.

### Welchen Kamerawinkel sollte ein Agent wählen?

[Der Kameraversuch](visual/orbit.mjs) rasterte für 900 Kandidaten die sichtbaren Oberflächenpunkte der Inseln. Er schätzt je Insel den Anteil ihrer allein projizierten Fläche, der nach Verdeckung durch die übrigen Inseln noch zu sehen ist. Die Vorauswahl lief mit 272 × 153, die Endauswahl mit 768 × 432 Pixeln. Der Näherungswert bewertet die Anordnung der Motive, keine Schönheit.

| Blick | Schwächste Insel sichtbar | Anteil des Bilds mit Geometrie |
| --- | ---: | ---: |
| Erster Studioblick | 30,9 % | 28,2 % |
| Gewählte Titelperspektive | 77,3 % | 24,0 % |
| Hohe Übersicht | 99,9 % | 14,8 % |

Der hohe Blick trennt die Inseln besonders gut, verkleinert aber Gebäude und schwächt ihre Fassaden. Für eine Abnahme braucht der Agent mehrere feste Ansichten. Ich würde mit Übersicht, Gegenansicht, Spawn, seitlichem Anlauf, Innenraum, Untersicht und Höhenschnitt beginnen. Beim Nachbessern bleiben Kamera, Projektion, Versionsstand und Licht gleich. Nur dann sagt eine Bilddifferenz etwas über die geänderte Form aus.

<a id="kamera"></a>

## 3 · Wie eine Kamera falsche Sicherheit erzeugt

![Nahbereich am Tor](media/near.png) ![Vollständiger Blick entlang derselben Achse](media/all.png)

**Situation.** Der Spieler steht im Nordhafen bei `[0.5, 96, -75.5]`. Die Kamera blickt aus Y 97,62 mit 82° horizontalem Sichtfeld nach Süden. Alle 35 × 19 × 49 Zellen der Aufnahme sind bekannt. Der Ausschnitt endet bei Z −38. Das Observatorium beginnt erst bei Z −27. Der Strahl in Bildmitte meldet keinen Treffer. Im vollständigen Export trifft er ein gewachstes Kupfergitter bei `[0, 97, 80]`. Das ist eine schematische Kollisionsdarstellung. Die optische Durchlässigkeit des Gitters im Spiel bleibt offen.

**Ursache.** [`Region::bounds`](../../native/region.rs) erlaubt bis zu 65.536 Zellen und 128 pro Achse. [`Scene::ray`](../../native/render.rs) endet am Rand des Gitters. Unbekannte Zellen *im* Gitter brechen den Strahl ab. Jenseits des Gitters sieht ein leer beendeter Strahl wie Himmel aus. `unknown = 0` beschreibt das untersuchte Volumen. Es sagt nichts darüber, wie vollständig der Bildinhalt ist.

**Kontrolle.** [Die Montage](visual/fusion.mjs) verwendet 37 tatsächlich nicht leere Exporte aus 45 vollständig gelesenen Quadern. Sie ordnet die Kacheln für diese Gitteranordnung und Kamera von vorn nach hinten. Ein Farbtest schließt aus, dass ein regulärer Flächenton versehentlich als Hintergrund gilt. 111.737 Vordergrundpixel blieben identisch, 17.129 kamen hinzu und 18.590 blieben ohne Treffer. Der Test gilt für die verwendete Palette und Auflösung.

**Zweiter Fehler.** In zwei Pixeln meldete die zuerst eingebundene Gesamtkarte Gold, wo der zusammengesetzte Blick keinen Treffer hatte. Die Strahlen durch `[218,58]` und `[293,58]` berührten eine exakte Gitterkante. Die schrittweise Strahlverfolgung setzte nur eine Achse fort. Rundungsfehler öffneten für einen Schritt eine eigentlich nur berührte Zelle. Der [Kantenversuch](prototypes/edge.patch) führt gleichzeitige Grenzübertritte gemeinsam aus. Die Tests enthalten auch einen knappen echten Treffer. Bei identischem korrigiertem Renderer waren sämtliche 147.456 RGB-Pixel der beiden Verfahren gleich.

**Entwurf.** [`panel.patch`](prototypes/panel.patch) erweitert `mc_view` um eine vom Betreiber namentlich freigegebene, ausschließlich lesbare Szene mit expliziter Kamera. Kamera und Weltbezug sind getrennt. Das Dateimodell hat hier den Bezugspunkt Y 96. Der Versuch begrenzt das Einlesen auf 256 Zellen je Achse und 3.145.728 Zellen insgesamt. Es entstehen keine schreibfähigen Referenzen. Normale Schematic-Pläne behalten ihre Grenzen. Das ist ein Vorschlag für eine zusätzliche Ansicht, keine Freigabe beliebiger Pfade.


### Was kostet dasselbe Bild?

Zwei [Wechselversuche](prototypes/lensbench.mjs) verglichen je 20 Bilder pro Weg mit je 147.456 identischen Farbwerten. Beide Wege nutzen dieselbe optimierte Versuchsversion. Der Timer umfasst den MCP-Abruf, die PNG-Dekodierung und gegebenenfalls die lokale Montage. Das Aufnehmen und Exportieren der Welt liegt vor der Messung.

| Bereitstellung | Aufrufe je Bild | p50 / p95 in ms | Vergleichstoken p50 | PNG-Bytes |
| --- | ---: | ---: | ---: | ---: |
| 37 freigegebene Einzeldateien jedes Mal laden und ansehen | 74 | 719,7 / 755,3 | 18.122 | 150.436 |
| Einmalig zusammengesetzte Gesamtdatei, erster Versuch | 1 | 145,0 / 148,9 | 170 | 20.551 |
| Nur die 14 vorher bekannten beitragenden Teile, bereits geladen | 14 | 254,0 / 269,3 | 2.733 | 73.138 |
| Dieselbe Gesamtdatei, zweiter Versuch | 1 | 144,3 / 149,0 | 170 | 20.551 |

Der zweite Vergleich bevorzugt die Einzelansichten. Zwei Sitzungen halten je sieben Referenzen. Welche 14 sichtbar sind, verrät das vorherige Bild. Bei einer neuen Kamera müsste man diese Auswahl erst treffen. Selbst hier sinkt die Medianzeit mit der Gesamtdatei um 43 %. Die Summe reiner SDK-Zeiten sinkt viel weniger, von 163,8 auf 138,5 ms im Median. Ein beträchtlicher Teil des Vorteils liegt beim zusammensetzenden Programm. Das Verfahren ist seriell. Eine parallele Montage wurde hier nicht gemessen.

### Ein Sichtwert ist noch keine Gestaltungsempfehlung

Die [Erweiterung für Sichtfelder](prototypes/sight.patch) zählt pro Bild, wie viele erste Treffer in bis zu zwölf vordefinierten Quadern liegen. Für die Zählung entfällt der Bildtransfer. Quader dürfen sich überlappen. Ihre Summe kann daher die Bildfläche übersteigen. [Sieben Ansichten je Hafen](prototypes/sight.mjs) ergaben 28 Messungen ohne Bildbytes. Für eine Richtung wurden zusätzlich die sieben PNGs und 30 einzelne Strahlen geprüft. Messung und PNG teilen sich denselben Strahlverfolger.

Am Tor entfallen 396 Pixel auf das Bett und 2.747 auf den Bereich der Himmelsringe. Seitlich sind 12.820 Pixel des Koi-Bereichs, aber nur **zwei** des eigentlichen Diamantblocks sichtbar. Die Landmarke und die Ressource sind unterschiedliche Ziele. Ich habe deshalb zwei [hängende Markierungen](prototypes/pendant.mjs) am Koi in der Spielwelt ausprobiert. Beide wurden geplant, tatsächlich gesetzt, aus fünf Positionen geprüft und mit bestätigter Rücknahme wieder entfernt. Plan und Rücklesung lieferten je Blick denselben RGB-Hash.

| Version | Zusätzliche Zellen | Markierung seitlich | Markierung nah | Oberer Motivbereich nah |
| --- | ---: | ---: | ---: | ---: |
| Ursprünglich | 0 | 0 | 0 | 2.573 |
| Kleine Markierung | 7 | 155 | 1.511 | 2.150 |
| Geschliffener Kristall | 21 | 1.008 | 9.077 | 144 |

| Ohne Anhänger | Kleine Markierung | Großer Kristall |
| --- | --- | --- |
| ![Blick vom Seitensteg auf den Koi](media/base-north.png) | ![Sieben Blöcke als Wegweiser](media/single-north.png) | ![Kristall vom Seitensteg](media/jewel-north.png) |
| ![Blick unter den Koi](media/base-near.png) | ![Die kleine Markierung aus der Nähe](media/single-near.png) | ![Der Kristall verdeckt die obere Kontur](media/jewel-near.png) |

*Oben vom Seitensteg, unten direkt am Koi. Native Tickbridge-Bilder mit der feineren Formtabelle. Die Kamera bleibt innerhalb einer Zeile unverändert.*

Die Markierung ist ein eigener Messbereich. Der eigentliche Generator bleibt seitlich in allen drei Varianten zwei Pixel groß. Der Kristall verdeckt aus der Nähe 94 % des zuvor sichtbaren oberen Bereichs. Ich behalte die ursprüngliche Fassung. Falls Probespieler die Insel nicht zuordnen können, würde ich die kleine Markierung gegen ein Bodenmuster testen. Das Ergebnis lässt sich am besten mit einer Aufgabe für neue Spieler beurteilen, etwa dem Finden des ersten Diamanten ohne Hilfetext.

**Fehlerquelle im Werkzeug selbst.** Im ersten Versuch belegte die dünne Kette so viel Raum wie ein Vollblock. [Die Datenerzeugung](../../tools/native-data.mjs) verwirft nicht darstellbare Sechzehntel. In der groben Vorschau erreichte die kleine Markierung deshalb seitlich 336 Pixel. Ein [Raster mit 32 Schritten](prototypes/fine.patch) ergibt die oben gezeigten 155. [Der Tabellenvergleich](prototypes/shapes.mjs) prüfte 387.502 Einträge in 13 unterschiedlichen Tabellen für 21 Spielversionen. 274.143 vorhandene Formen bleiben geometrisch gleich, 535 werden ergänzt, davon 67 für Protokoll 777. Die komprimierten Tabellen wachsen zusammen um 1.734 Bytes. Kollisionskörper bleiben eine Näherung für das sichtbare Modell, besonders bei Glas, Laub, Gittern und beleuchteten Flächen.

**Konsequenz.** Eine günstige Vorauswahl sollte zunächst vereinfachte Geometrie und verdeckte Bereiche bewerten. Hochauflösende Bilder und genaue Strahlen braucht man nur für Streitfälle. Zurückgeben würde ich Aufnahmegrenzen, Abbruchgrund pro Strahlklasse, sichtbare Pixel pro Ziel, Bildrechteck und einen prüfbaren Beispielstrahl. Die ursprüngliche Fassung, die Kandidaten und feste Kameraposen gehören zur Entscheidung. Ohne sie begünstigt ein reiner Sichtwert große, störende Objekte.

## 4 · Warum weniger Aufrufe teurer sein können

### Wiederverwendung des Torbogens

Das [Tor](arch.mjs) belegt 311 Zellen mit 32 unterschiedlichen Zuständen. Mit der Luft enthält die Aufnahme 33 Zustände. Der Entwurf braucht 122 von 128 zulässigen Modellteilen. Für einen einzigen Lichtwechsel bei `[7,9,5]` musste ich dem Rust-Release das Modell erneut beschreiben. Der [Vorversuch](pilot.mjs) prüft auch den abgelehnten direkten Aufbau auf einem Plan. [Der Wechselversuch](paired.mjs) nutzte danach jeweils denselben unveränderten Bogen. Vor und nach jedem Durchgang wurde der leere Raum geprüft.

| Vom freigegebenen Eingang bis zum kontrollierten Bau | Aufrufe | p50 / p95 in ms | Eingabe p50 | Ergebnis p50 | Summe p50 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Live-Modell → Bauen → Prüfen | 3 | 49,5 / 50,9 | 2.979 | 631 | 3.610 |
| Aufnahme → Vorlage laden → Bauen → Prüfen | 4 | 49,4 / 51,3 | 157 | 753 | 909 |

Die Variante mit vier Aufrufen benötigt etwa ein Viertel des Kontextbudgets. Die Differenz der Medianzeiten von 0,155 ms reicht für keine Rangfolge. Studio selbst meldete im Median 1,53 und 1,45 ms Bearbeitungszeit. Das passt zum Einplanen des Schreibvorgangs auf dem Server-Tick. Ein schnellerer Parser allein beseitigt diese Wartezeit nicht.

<a id="vorlagen"></a>

### Eine Kopie bewegt den Torbogen

Die beiden Tickbridge-Implementierungen können hier unterschiedlich viel. Im [JavaScript-Server](../../server.mjs) kennt `mc_model` bereits `source`, `rotate`, `mirror` und überlagerte Schritte. Ein Tor mit getauschter Leuchte lässt sich aus einem vorhandenen Modell in **einem** Aufruf erzeugen. Das [Modell im Rust-Release](../../native/model.rs) verlangt für `ref` eine Vermessung. Ein anderer Entwurf wird als `SURVEY_REQUIRED` abgelehnt.

Im [Vergleich](copy.mjs) lud ein zweiter Client ohne Bau- oder Bewegungsfreigabe den echten Sponge-Export aus dem Rust-Vorversuch. Drei Details haben die Arbeit bestimmt.

1. **Selbst der Entwurf hängt vom Standort ab.** 156 Blöcke über dem JS-Spieler scheiterte die Modellierung mit `OUT_OF_RANGE`. [Die Implementierung](../../src/terrain.mjs) vergleicht jeden Entwurf sofort mit einem Weltausschnitt. Ich habe das Modell in Spielnähe gerechnet und erst bei der Platzierung dem Bauplatz zugeordnet.
2. **Der Bezugspunkt ändert sich beim Kopieren.** Im 15 × 14 × 7 großen Export lag die untere Ecke bei `[-7,0,-3]` relativ zum Tor. Die belegten Zellen begannen bei `[-6,0,-2]` und passten in 13 × 14 × 6. Der Import berücksichtigt den Versatz. `voxels(data, base, true)` zählt bei einer Referenz dagegen ab der engeren Ecke. Gleicher Anker, unveränderte Kopie, sechs Blöcke Ost- und zwei Blöcke Südversatz. Bei 594 Positionen änderte sich dadurch der Vergleich mit dem originalen Tor. Der naive Lichtwechsel erzeugte einen **312. Block**. Nach der Umrechnung liegt die Leuchte bei `[6,9,4]` in der Vorlage. Auch der Versatz des Ankers muss mitdrehen.
3. **Automatik verändert den Entwurf.** Eine JS-Neubeschreibung verband vier Zäune nach Norden. [Die Detailfunktion](../../src/model.mjs) prüft Nachbarn für implizite Zustände. Mit explizitem `north=false` stimmten alle Zustände mit dem Rust-Modell überein. Für einen Neubau können diese Verbindungen erwünscht sein. Bei einer Kopie sollte die Wahl zwischen Erhalten und Neuberechnen sichtbar sein.

Eine vollständige Beschreibung der Variante kostete in JS 3.420 Eingabe- und 702 Ergebnistoken. Aus der Referenz mit korrigiertem Anker waren es für dieselbe Orientierung 76 und 700. Die Eingabe schrumpft um fast 98 %, der automatisch berechnete Weltvergleich bleibt teuer. Vier Drehungen und vier Spiegelungen ergaben nach der Korrektur je 311 korrekte Zustände. Ein zusätzliches asymmetrisches Goldfeld in den Spiegeltests macht eine vertauschte Seite erkennbar.

### Wie zuverlässig ist ein Spiegelwerkzeug?

Ich habe [alle 19.474 vom Studio-Filter zugelassenen Zustände](prototypes/orientation.mjs) aus 1.197 Blockarten in einem [isolierten Paper-Test](prototypes/orientation/Turns.java) je achtmal ausgewertet. Für jeden Zustand gibt es vier Drehungen sowie vier Drehungen nach einer Spiegelung der X-Koordinate. Zuerst habe ich die vollständigen Zustände von JS und Papers `BlockData` verglichen. Dann wurde unabhängig vom Namen geprüft, ob die neue Kollisionsform geometrisch der gedrehten oder gespiegelten Ausgangsform entspricht.

| Operation | JS und Paper gleich | Verschiedene Zustände | JS verweigert | Abweichende Form in JS | Abweichende Form bei Paper-Transformation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Identität | 19.474 | 0 | 0 | 0 | 0 |
| 90° im Uhrzeigersinn | 19.408 | 56 | 10 | 146 | 202 |
| Spiegelung der X-Koordinate | 17.018 | 2.446 | 10 | 75 | 2.515 |
| Spiegelung und 90° | 17.002 | 2.462 | 10 | 112 | 2.568 |

Die letzten beiden Spalten beziehen sich auf alle erzeugten Formen der jeweiligen Methode. Sie lassen sich mit der Spalte für verschiedene Zustände überlappen. Zehn Schienenzustände lehnt JS bei jeder nichttrivialen Umformung ab.

**Ein konkreter Eckfall.** Bei einer nach Norden gerichteten oberen Innentreppe wird `inner_left` im geometrischen Spiegel zu `inner_right`. Die JS-Routine tauscht die Seite. Papers direkte Spiegeloperation behält sie in diesem Fall bei. Die resultierende Kollision hat die Ausbuchtung auf der ursprünglichen Seite. Für 1.552 Treppen- und zwölf Ambosszustände unterscheiden sich bei Paper auch die beiden mathematisch gleichwertigen Wege „90° drehen, dann spiegeln“ und „spiegeln, dann 270° drehen“. Die vier reinen Drehungen und die doppelte Spiegelung für sich ergaben immer den Ausgangszustand. Damit wäre ein Test nur auf Umkehrbarkeit zu schwach.

Die Formprüfung benutzt `BlockData.getCollisionShape` an einer festen Position in der leeren Laborwelt. Sie vergleicht die Vereinigung der Quader in den durch ihre Grenzflächen gebildeten Teilräumen. Koordinaten werden auf ein Milliardstel Block gerundet. Andere Zerlegungen derselben Fläche zählen als gleich. Positionsabhängige Versätze, Nachbaraktualisierungen, Blockentitäten und Texturorientierung brauchen eigene Abnahmen. Beispielsweise hat ein angebissener Kuchen keine frei drehbare Bissseite. Eine Abweichung kann also durch den Block selbst bedingt sein.

**Folgerung für Rust.** Im [isolierten Vorlagenversuch](prototypes/template.patch) behalte ich nur Zustände, für die die JS-Abbildung verfügbar ist, die Kollisionsform in allen acht Fällen stimmt und die Abbildungen auch in Kombination konsistent bleiben. 19.318 Zustände bestanden, 156 bleiben gesperrt. Die Tabelle für eine Vierteldrehung und eine Spiegelung belegt 142.892 Bytes, gilt ausschließlich für die getestete Version und benötigt zur Laufzeit keinen Aufruf bei Paper. Alle 207 Zustände der Arena sind abgedeckt. Selbst das garantiert keine pixelgenaue Spiegelung. Ein Agent sollte im Zweifel den betroffenen lokalen Block sehen und bewusst eine Ersatzform wählen.

### Vier Tore aus einer Vorlage auf Paper

Das Ziel ist in jeder Variante dasselbe. Vier Torbögen mit je einer neuen Leuchte umschließen einen leeren Platz. Zwei echte Implementierungen und die isolierte Erweiterung durchliefen den [gleichen Test](copy.mjs) in getrennten Welten. Die Zeilen umfassen Erzeugung, Übertragung, Platzierung und Vergleich. Bei der JS-Variante ist das Laden der Vorlage im Modellwerkzeug enthalten. Bei der experimentellen Rust-Variante ist das eine vorgelagerte `mc_schematic`-Anfrage. Einmalige Einrichtung, Kontrollmodelle, Fehlversuche und unabhängige Abnahme sind separat.

| Variante | Aufrufe | Eingabe | Ergebnis | Summe | Zusätzlicher binärer MCP-Inhalt |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rust-Release, vier vollständige Beschreibungen | 12 | 11.489 | 2.522 | 14.011 | 0 |
| JS-Vorlage, vier separate Exporte, normaler Rust-Bau | 25 | 1.081 | 6.784 | 7.865 | 3.465 Bytes |
| Rust-Versuch, eine Vorlage und vier lokale Varianten | 13 | 702 | 3.017 | 3.719 | 0 |

Für die beiden Vorlagenwege muss die ursprüngliche Schematic vorab bereitliegen. Bei JS kommen eine zweite Sitzung samt Spielverbindung, ein zweiter Katalog und ein lokal freigegebener Übergang von den vier Exporten zu den vier Dateinamen hinzu. In diesem Versuch kostete die vorbereitende JS-Vermessung weitere 517 Vergleichstoken. Die vier Binärdaten sind vor der Base64-Kodierung gezählt. Der Vorlagenversuch vergrößerte den Eintrag für `mc_model` im Werkzeugkatalog von 375 auf 548 Vergleichstoken. Die gegenüber der Neubeschreibung rund 73 % geringeren Tokenkosten des Arbeitsgangs sind daher vor allem bei wiederholten Änderungen interessant. Es handelt sich um einzelne Funktionsläufe ohne Geschwindigkeitsvergleich.

![Vier auf Paper gesetzte und von einer anderen Verbindung gelesene Torbögen](media/arches.png)

*Isometrische Ansicht aus `mc_view` eines weiteren Spielers. Alle drei Varianten lieferten dieselbe Schematic über 45 × 14 × 45 Zellen. 1.244 Blöcke, 27.106 freie Zellen, null Unbekannte, null Abweichungen. Jede der zwölf Platzierungen war `serverObserved`.*

**Wichtig für die Schnittstelle.** Die Erweiterung akzeptiert einen unabhängigen Entwurf, kein Abbild mit eingebetteter Weltbeobachtung. Der Ursprung der Vorlage bleibt einschließlich leerer Ränder erhalten. Ein expliziter Drehpunkt landet auf der Zielkoordinate. Exakte Ersetzungen wirken einmalig und vor den lokalen Änderungen. Danach folgen Spiegelung und Drehung. Nur eine frische Aufnahme des Zielorts erzeugt einen für Studio prüfbaren Plan. Neun negative Kontrollen betrafen Winkel, Drehpunkt, Weltgrenze, nicht unterstützte Form, doppelte und zu viele Ersetzungen, Aufnahme als Vorlage, Plan mit Weltbezug als Vorlage und Direktbau ohne Zielaufnahme. Alle neun wurden abgelehnt. Die vier asymmetrischen Spiegelvarianten stimmten ebenfalls.

### Ein kompletter Bau mit drei Darstellungen

Einzellauf je Strategie mit derselben ersten Geometrie aus 81.948 Blöcken. Die [Aufteilung](tiles.mjs) bildet horizontale Lagen, fasst volle Quader zusammen oder kodiert verschiedenfarbige kurze Reihen als exakte Verläufe. Die Tabelle zählt den Kern je Kachel inklusive Vergleich. Positionierung, zweiter Beobachter, Bilder, Neustart und Tests stehen im Datensatz getrennt.

| Darstellung | Aufrufe | Schreibvorgänge | Eingabe | Ergebnis | Summe SDK-Zeit | Studio-Zeit |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Quader | 711 | 237 | 596.468 | 113.546 | 11,62 s | 307 ms |
| Gemischte Reihen | 390 | 130 | 617.673 | 65.373 | 6,35 s | 341 ms |
| Benannte Dateien | 104 | 26 | 4.164 | 16.259 | 1,47 s | 419 ms |
| B mit 82.088 Blöcken, Dateien | 108 | 27 | 4.346 | 17.642 | 1,45 s | 366 ms |
| Spielversion mit 82.088 Blöcken, Dateien | 108 | 27 | 4.329 | 17.683 | 1,58 s | 401 ms |

Weniger Teile bedeuten bei gemischten Reihen längere Materiallisten. Die Eingabe wächst. Der Dateipfad ist bei wiederverwendbaren Inhalten attraktiv, verlagert jedoch die Erzeugung und Freigabe auf den Betreiber. Der Lauf für B hatte insgesamt 232 Werkzeugaufrufe und 49,24 s aufsummierte SDK-Zeit. Bei der späteren Spielkarte waren es 222 und 49,97 s. Diese zwei Einzelbeobachtungen dienen der Kontrolle, beim zweiten Lauf wurde parallel gerendert. Die vollständige spätere Rücklesung beanspruchte weitere 100 Aufrufe, davon 45 Aufnahmen und 37 Exporte. Das ist der Preis des hier gewählten Nachweises. Nicht jede Entwurfsrunde braucht eine vollständige Weltprüfung.

**Bauteile statt Wiederholung.** [Eine Offline-Gegenprobe](prototypes/revision.mjs) rekonstruiert alle neun Inseln aus drei Vorlagen, Drehungen und 3.083 lokalen Überschreibungen. In derselben JSON-Kodierung fällt die Größe von 1.190.629 auf 588.266 Bytes, komprimiert von 238.411 auf 151.696. Das sind Größen des konkreten Entwurfsformats. Eine kompakte Sponge-Datei belegt für B nur 58.201 Bytes. Bauteile lohnen sich vor allem für nachträgliche Änderungen. Das Werkzeug sollte eine Vorlage mit lokalem Ursprung, belegten Zellen und drehbaren Blockeigenschaften speichern können. Dann bleiben vier Torvarianten gemeinsam bearbeitbar. Unterschiedliche Details und explizit leere Zellen brauchen getrennte Masken.

<a id="gesamtbau"></a>

### Spart eine Vorlage auch bei allen neun Inseln?

Im [vollständigen Bauversuch](prototypes/instances.mjs) wurde ausschließlich die Spielkarte betrachtet. In der Mitte bleiben sieben Einzeldateien. Ein Hafen besteht aus vier Schichten, ein Koi aus einer. Diese fünf wiederverwendbaren Dateien ergeben mit den sieben der Mitte **zwölf statt 27 freizugebende Dateien**. Darin steckten 26.327 statt 66.871 Bytes komprimierter Geometrie. Die Arena brauchte weiterhin 27 einzelne Platzierungen.

Für jede Drehung habe ich im lokalen Koordinatensystem die häufigste gewünschte Abbildung eines Blockzustands ermittelt. Eine Ersetzung kommt nur dann in Betracht, wenn dadurch mehrere Einzeländerungen entfallen. Aus den 3.083 abweichenden Stellen entstanden insgesamt 45 Ersetzungspaare und 201 individuell zu setzende Zellen in 102 Modellteilen. Sie erhalten unter anderem die Wappen und hellen Stellen der Baumkronen. Die fertige Gestaltungsabsicht lag für diesen Vergleich bereits vor.

| Arbeitsweise | Dateien | Ungültige Referenzen | Bau und Vergleich | Standortwechsel einschließlich erster Anfahrt | Aufrufe zusammen | Vergleichstoken zusammen |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Einzeldateien, unveränderter Release | 27 | 0 | 108 | 9 | 117 | 23.461 |
| Gleiche Vorlage an allen vier Häfen setzen | 12 | 0 | 93 | 18 | 111 | 27.209 |
| Jeden Hafen komplett bauen | 12 | 12 | 117 | 9 | 126 | 33.687 |
| Zwei Schichten je Besuch kombinieren | 12 | 0 | 93 | 12 | 105 | 26.273 |

Gezählt sind vollständige Bauabläufe einschließlich Laden der Modelle und aller Fehlversuche im jeweiligen Durchlauf. Für die Anfahrt zählt ein gemeinsamer `mc_scenario`-Aufruf mit zwei Spielern. Zusätzliche Messungen wie die Positionsstichprobe, der zweite Leser, Stützprüfung auf Paper, Neustart und komplette Rücklesung sind ausgeklammert. Die drei Vorlagenreihen liefen mit demselben Testprogramm. Alle 27 Zwischenstände waren jeweils gestützt. Nach jedem Neustart verglich der Server die 82.088 Sollblöcke. Der unveränderte Release erreichte in allen drei abschließenden Rücklesungen null Abweichungen für das gesamte Volumen.

**Der Engpass ist die Lebensdauer der Referenzen.** Ein Zielort erzeugt neben der benutzten Vorlage noch einen Plan und ein neues Vergleichsraster. Bei nur acht Speicherplätzen verdrängen aufeinanderfolgende, verschiedenartige Bauteile die zuerst benötigte Vorlage. Beim nächsten Hafen scheitert der erste Zugriff. Je Fehler kommt ein erneutes Laden und Modellieren hinzu. Das betraf alle zwölf Zugriffe bei den drei weiteren Häfen. Wenn der Agent stattdessen viermal dieselbe Schicht baut, bleibt die Vorlage verfügbar, aber er muss öfter die Position wechseln.

**Gegenprobe mit einer berechneten Reihenfolge.** Der [Planer](prototypes/schedule.mjs) prüfte 82.705 Zustände für die 16 Hafenabschnitte. Er berücksichtigt die zwei Stützabhängigkeiten pro Hafen sowie die Verdrängung in einem Speicher mit acht Plätzen. Im Modell zählt ein Laden so viel wie ein Standortwechsel. Erst baut er an jedem Hafen die beiden tragenden Schichten. Am letzten Hafen erledigt er gleich die beiden anderen und fährt danach die übrigen drei Häfen nochmals an. Sieben Hafenbesuche und vier Vorlagenladungen entsprechen der Rechnung. Die lokale Suche kostete hier einmalig rund 651 ms. Für genau dieses kleine Beispiel lässt sich die Zweiergruppierung auch direkt wählen. Für beliebige Welten wäre eine vollständige Suche zu teuer.

**Entscheidung.** Für eine vorab bekannte unveränderte Karte würde ich die Einzeldateien beibehalten. Die beste hier erprobte Vorlagenreihenfolge spart zwölf Aufrufe und rund 61 % Dateivolumen, benötigt jedoch rund 12 % mehr Kontext. Eine Vorlage lohnt sich besonders, wenn der Agent ein Bauteil während des Entwurfs häufig anpasst oder ein Betreiber weniger Dateien freigeben möchte. Das MCP sollte Modellquellen getrennt von kurzlebigen Weltaufnahmen verwalten. Eine kleine, begrenzte Menge explizit gehaltener Entwürfe mit Größe, Ablauf und Freigabe genügt. Die Quelle darf niemals eine Zielbeobachtung ersetzen. Die Konstruktion braucht weiterhin eine aktuelle, örtlich passende Ausgangslage.

**Zusätzlicher Fehler bei der Kontrolle.** Ein früher Durchlauf mit der berechneten Folge stoppte nach dem vierten Bauauftrag. Die 3.555 neuen Zellen waren gesetzt, alle vier Aufträge zusammen ergaben 12.356. Der zweite Spieler sah ebenfalls 3.555 Änderungen. Die Antwort des Prüfplugins war bei Aufruf 35 bereits `observed`. Die unmittelbar folgende Logabfrage 36 fand die Zeile noch nicht. Im gespeicherten Serverprotokoll nach dem Stopp stand die korrekte vierte Zeile mit null ungestützten Blöcken. Die Spielverbindung und die getrennte Konsolenausgabe haben keine gemeinsame Empfangsreihenfolge. [Der Logleser](../../native/lab.rs) liefert den aktuellen Stand. Die genaue Verzögerung ist hier unbekannt. Die [Kontrolle](build.mjs) liest nach einem leeren Ergebnis nach jeweils einem Tick erneut, höchstens fünfmal. Im frischen Durchlauf war kein zweiter Leseversuch nötig. Eine begrenzte Warteoption mit Cursor und Startkennung würde die Zusatzaufrufe vermeiden. Der erfolgreiche Wiederholungslauf steht in `design.instances.planned`, die unterbrochene Messung separat in `design.journalGap`.

<a id="revision"></a>

## 5 · Eine Revision kann mehr Kontext als ein Neubau kosten

### Was die aktuelle Version schützt

Im [Kontrollversuch](cases.mjs) gelang eine Goldplatzierung. Dieselbe Anfrage-ID lieferte das gespeicherte Ergebnis. Eine Ersetzung durch Kupfer und die Entfernung durch Luft scheiterten mit `STALE_EDIT`. Nach einer zweiten Platzierung war die erste Rücknahme mit `NO_UNDO` gesperrt. Selbst nach Rücknahme des zweiten Eingriffs blieb das Gold stehen. Das ist eine sinnvolle Schutzfunktion für unbekannte oder fremde Inhalte. Nach einem gestalterischen Review braucht der Ersteller trotzdem einen sicheren Weg zur Korrektur.

Der [Rust-Teil](../../native/studio.rs) vergleicht den Plan mit einer bekannten Basis. [Studio](../../plugins/Studio/Studio.java) prüft vor dem Schreiben alle Ziele samt bereits passenden Zuständen, Welt, Distanz, geladenen Chunks, Materialfreigabe und Personen im Ziel. Es führt pro Spieler genau eine letzte Platzierung. Der dafür benötigte Plan lebt im selben [Speicher wie Leseaufnahmen](../../native/region.rs). Acht Aufnahmen und fünf Minuten sind die jeweiligen Grenzen. Die Aussage `undoable` ist eine Momentaufnahme. Sie garantiert keine spätere Rücknahme.

Drei gültige Vorschauen scheiterten erst beim Schreiben an `STUDIO_LIMIT`. Die Proben umfassten 4.352 Ziele, eine 65 Blöcke breite Box mit nur zwei Zielen und 97 unterschiedliche Zustände. Die Grenzen liegen bei 4.096 Zielen, 64 Blöcken pro Achse und 96 Zuständen. Hinzu kommen das Paketlimit und die lokale Reichweite. Ein Feld in der Vorschau mit den überschrittenen Grenzen und einer begründeten Teilung könnte alle drei vorher abfangen. Der Server muss weiterhin selbst prüfen.

### Mit dem normalen Studio

[Der Wechselversuch](layers.mjs) trennt 79.037 gemeinsame Zellen und sieben im Voraus bekannte veränderliche Bereiche. Eine Person setzt den Rahmen aus 23 Kacheln. Sieben weitere erhalten je einen Bereich und je eine Rücknahmemöglichkeit. Das ergibt 29 Dateinamen und acht Baukonten. Version A enthält 2.911 weitere Blöcke. Version B enthält 3.051.

1. Der Wechsel aller sieben Bereiche gelingt dreimal. A → B braucht 28 Aufrufe einschließlich der Prüfung der leeren Stellen. B → A und erneut A → B benötigen je 21 nach den vorbereiteten Plänen.
2. Zwischen Rücknahme und Neubau klafft bei 20 von 21 Einzelwechseln für einen Server-Tick eine Lücke, einmal für zwei. Dann kann schon ein Beobachter eine falsche Geometrie sehen.
3. Acht neue Aufnahmen auf dem letzten Konto verdrängen den Plan. Die Rücknahme scheitert mit `STALE_REGION`. Der Endzustand stimmt auch nach Neustart. Das Verfahren ist ungeeignet für eine unangekündigte Änderung nach der ersten Besichtigung.

### Mit einem einzigen Baukonto

Zuerst simulierte [ein lokales Modell](prototypes/revision.mjs) die 3.051 Zustandswechsel in beide Richtungen. Der komprimierte Unterschied belegt 10.139 Bytes. Ein zur Hälfte erfolgter Lauf brauchte nur 1.526 weitere Änderungen. Eine Wiederholung schrieb null. Bei Konflikt, unbekannter Zelle oder fehlender Zuständigkeit schrieb das Modell nichts. Der Simulator kennt die gesamte Karte auf einmal. Diese Eigenschaft darf man nicht auf den Server übertragen.

Danach folgte [ein echter Versuch](prototypes/revise.mjs) mit [zwei gemeinsam geänderten Testkomponenten](prototypes/revise.patch). Nur eine eigens freigegebene, statische Laborinstanz bietet `mc_construct` mit `revise` an. Der Client schickt den vollständigen alten und neuen Zustand je Ziel über denselben signierten Studio-Kanal. Das Plugin merkt sich erfolgreiche eigene Platzierungen in dieser Welt bis zu einer Obergrenze von 100.000 Positionen. Eine frische Beobachtung einer fremden Zelle gibt kein Schreibrecht. Bei Entfernung muss ausdrücklich Luft im Plan stehen. Eine erfolgreiche Revision verwirft die letzte gewöhnliche Rücknahme.

- Ein Client baute A mit den regulären 26 Vorlagen. Erst danach berechnete das Programm die abweichenden Bereiche für B. Die erste Umgestaltung benötigte zehn Schreibvorgänge für 2.911 Ersetzungen und 140 Ergänzungen. Die sieben Inselpositionen bestimmten nur die Reichweite.
- Nach acht neuen Aufnahmen und einer Trennung mit neuem Verbindungsmarker gelang die Rückkehr zu A samt 140 gezielten Entfernungen. Ein weiterer Wechsel stellte B wieder her. Jede der 9.153 Änderungen wurde von Studio geprüft und anschließend im Client abgeglichen.
- Die Kombination aus eigener und fremder Zelle ergab `NOT_OWNED`. Stein und Gold blieben auch aus Sicht des zweiten Clients und des Paper-Beobachters unverändert. Ein veralteter Plan ergab `STALE_EDIT`. Die identische Anfrage-ID lieferte die vorherige Antwort. Nach einem Serverneustart war der Eigentumsnachweis fort. Ein neuer Versuch mit frischer Aufnahme scheiterte erwartungsgemäß. Alle 82.088 Sollblöcke waren vorhanden.

**Geltungsbereich.** Der Prototyp garantiert die Vorprüfung pro Paket. Er macht aus zehn räumlich getrennten Eingriffen keine atomare Operation. Er verweigert die Ersetzung von Blockentitäten und verliert die Zuordnung nach Neustart. Normales Abbauen und Setzen entziehen den lokalen Nachweis. Fremde Plugins, die einen Block unbemerkt gegen einen identischen Zustand tauschen, bleiben ein offener Fall. Dieses Experiment ist ausdrücklich auf das isolierte Labor beschränkt.

### Was kostet eine vollständig geprüfte Änderung?

Für denselben ersten Wechsel A → B haben drei neue Versuchswelten unterschiedliche Datenwege genutzt. Alle drei Prüfungen vergleichen sämtliche betroffenen alten und neuen Zustände. Gezählt sind die sieben Positionswechsel, die Planung, die Vorprüfung, das Schreiben und der nachfolgende Vergleich. Die absichtlich abgelehnten Kontrollen, Neustarts und unabhängigen Gesamtabnahmen stehen außerhalb dieser Phase.

| Verfahren | Aufrufe | Eingabe | Ergebnis | Summe | Schreibvorgänge |
| --- | ---: | ---: | ---: | ---: | ---: |
| Einzelne Modellteile und vollständige Differenzseiten | 77 | 35.731 | 108.714 | 144.445 | 10 |
| Gleiche Modellteile, Live-Aufnahme und Prüfwert | 37 | 33.487 | 6.411 | 39.898 | 10 |
| Pro Bereich ein lokal vorbereiteter Ausschnitt und Prüfwert | 35 | 1.389 | 5.416 | 6.805 | 7 |

Die 30 Differenzseiten allein verbrauchten 101.688 Ergebnistoken. Die zweite Variante spart diese Antworten und zehn getrennte Aufnahmen. Die dritte nutzt zusätzlich einen vom Betreiber festgelegten Eingangsplatz, in den der lokale Generator nacheinander sieben kleine Vorlagen mit zusammen 6.075 Bytes legt. Das MCP kann die Datei nur lesen. Die Rückrichtung braucht vier zusätzliche Schreibvorgänge, weil das Einlesen einer Schematic die Luft transparent behandelt und das gezielte Entfernen von 140 Ergänzungen explizite Schnittmasken erfordert.

**Wie die Prüfung funktioniert.** [Das Rust-Experiment](prototypes/digest.patch) und [der unabhängige Generator](prototypes/delta.mjs) bilden einen SHA-256-Wert über dieselben geordneten Tripel aus Zellindex und vollständiger alter und neuer Zustands-ID. Der Kopf bindet Format, Protokoll, Datenversion, Ursprung und Größe ein. In einem weiteren Kontrolllauf wurden alle 30 Teilpläne der drei Richtungen sowohl per Prüfwert als auch per vollständiger Differenz verglichen. Ein absichtlich falscher Vorzustand bei gleicher Geometrie wurde erkannt. Der Prüfwert ersetzt keine Sichtprüfung eines neuen Entwurfs und erteilt kein Schreibrecht. Ohne bekannten Sollplan braucht der Agent weiterhin eine verständliche Differenz. Bei Abweichung muss er anhalten und die betroffenen Zeilen abrufen.

Hier sinken die Vergleichstoken um **95,3 %**. Die aufsummierte SDK-Zeit sinkt dabei nicht. Die drei Einzelwerte liegen bei 6,85, 6,95 und 6,90 Sekunden. Im letzten Versuch verbrauchten allein die sieben Stationswechsel 6,33 Sekunden. Wer den gesamten Ablauf beschleunigen will, sollte zuerst die Bearbeitungsreihenfolge und die Zahl der nötigen Standortwechsel prüfen. Die Reichweiten- und Ladegrenzen bleiben bestehen.

### Was passiert nach einem Abbruch?

Im [Wiederaufnahmeversuch](prototypes/revise.mjs) trennte ich den Bauclient nach dem fünften von sieben Schreibvorgängen. Ein zweiter Spieler setzte im nächsten Arbeitsbereich einen Goldblock. Nach der Wiederverbindung verließ sich der erste Client auf den erneut eingelesenen Zustand und den Vergleich mit A und B. Die folgenden Werte stehen unter `design.resume.interruption` in den [Messdaten](evidence/study.json).

| Phase | Bereits fertig | Neu bestätigt | Schreibvorgänge | Alle Aufrufe der Phase |
| --- | ---: | ---: | ---: | ---: |
| Bau bis zur Trennung | 0 | 2.049 | 5 | 26 |
| Wiederaufnahme mit fremder Änderung | 2.049 | 0 | 0 | 21 |
| Nach Rücknahme durch den zweiten Spieler | 2.049 | 1.002 | 2 | 25 |
| Erneute vollständige Prüfung | 3.051 | 0 | 0 | 21 |

Beide Spieler sahen den Goldblock nach der Verweigerung weiterhin. Bei einem dritten Zustand im Paket stoppt der Ablauf an dieser Stelle. Die ersten fünf Pakete waren bereits vollständig in B. Die noch offenen zwei Pakete befanden sich nach Freigabe vollständig in A. Genau diesen Fall deckt der Versuch ab. Eine mitten im Paket abgebrochene Änderung oder ein späterer Konflikt wird dadurch weder automatisch bereinigt noch zurückgerollt. Verbindungswechsel, Fremdeingriff, Rücknahme und Kontrollaufrufe der Versuchsleitung sind eigene Phasen.

Nach dem Serverneustart verweigerte Studio mangels Zuordnung den nächsten Änderungsversuch mit `NOT_OWNED`. Zwei neue Leser fanden anschließend den vollständigen Zielzustand in allen 2.588.119 Zellen. Die Prüfung eines bereits abgeschlossenen Auftrags kostet immer noch 21 Aufrufe. Eine begrenzte Historie mit Weltbezug und Nachweisen pro Teil könnte das reduzieren. Sie müsste Wiederanlauf nach einem Prozessabsturz, eine feste Lebensdauer und die Erkennung zwischenzeitlicher Änderungen ausdrücklich regeln.

## 6 · Bauabnahme aus drei Perspektiven

**Eine Bestätigung ist an eine Quelle gebunden.** Im ersten abgebrochenen Bau bestätigte `mc_construct` für Koi 3 alle 3.431 geschriebenen Zustände mit `effect.status = serverObserved`. Der Erbauer verglich seinen Plan sofort ohne Unterschied. Im unmittelbar folgenden Aufruf hatte der zweite Spieler erst 2.853 der erwarteten 3.431 Unterschiede gegenüber der leeren Ausgangslage gesehen. Beide Spieler lasen nach Neustart alle 29.068 Zellen des Bereichs ohne Abweichung. Das spricht für zeitversetzte Paketverarbeitung. Den genauen Paketverlauf hat der Versuch nicht aufgezeichnet.

[Die überarbeitete Prüfung](build.mjs) wartet ausschließlich beim betreffenden Leser und wiederholt den Vergleich begrenzt. Der Lauf für B brauchte sieben zusätzliche Warteaufrufe von je einem Tick. Diese Zahl zählt Versuche, keine sieben defekten Kacheln. Bei einer langen Aufnahme kamen außerdem nach dem Ortswechsel 43.680 bekannte und 2.730 unbekannte Zellen bis zum Timeout zusammen. Ein leeres Feld im Speicher darf keinen Abbau rechtfertigen.

**Material ist kein vollständiger Zustand.** Eine Treppe mit Nord- und dieselbe mit Südausrichtung ergaben jeweils `matches=true` für `minecraft:smooth_sandstone_stairs` im Paper-Snapshot. Die Orientierung war nur über `mc_survey` unterscheidbar. [Der Beobachter](../../plugins/Observer/Observer.java) liest den Materialnamen. Er misst die Reichweite von acht Blöcken zur ganzzahligen Blockecke. Im Kantenbereich führte das zu `server=null` trotz erreichbarer Blockmitte. Der Lauf für B prüfte 160 verfügbare Materialstichproben. Sie ergänzen die vollständige Rücklesung.

**Was der Abschluss belegt.** Beim [Export](atlas.mjs) erfassten zwei neue Leser nach Neustart 45 Quader mit insgesamt 2.588.119 Zuständen. 37 enthalten Blöcke. Der Abgleich mit dem Entwurf schloss auch die Luft ein. Es gab null unbekannte Zellen und null Abweichungen. Mehrere Läufe für B erzeugten dieselbe Schematic mit dem in [den Messwerten](evidence/study.json) hinterlegten Hash. Das bestätigt die Geometrie im ruhenden Labor, keine Entity-Daten, Lichtwerte oder Texturen.

**Vorschlag.** Ein begrenzter Vergleich sollte auf einen benannten Beobachter oder einen bestimmten Zielzustand warten können. Der Bericht muss pro Quelle den Marker, Zeitpunkt, bekannte Zellen, fehlende Daten und gegebenenfalls Konfliktbeispiele ausgeben. Bei einer reinen Materialfrage reichen Stichproben. Für Treppen, Zäune, Türen und Betten ist ein optionaler vollständiger Paper-Zustand wertvoll. Bei Zeitüberschreitung nur gezielt nachlesen. Niemals aus einer verspäteten Leseransicht denselben Schreibvorgang neu ableiten.

<a id="halt"></a>

### 40 lose Details in einer vollständig bestätigten Karte

**Das Risiko lässt sich mit einem einzigen Wollblock auslösen.** Nach einer gespielten Achterpartie war der vollständige Raum von Fassung B unversehrt. In einer zweiten, gezielten Probe stellte ein Spieler gekaufte Wolle neben den Löwenzahn bei `[46,96,-46]`. Die Blume verschwand. Unter der Laterne bei `[9,99,12]` passierte beim Setzen noch nichts. Erst der Abbau der Wolle löste die Leuchte. Das Spiel übernahm beide Stellen als Teil der ursprünglichen Karte und entfernte deshalb beim Reset nur die Spielerblöcke. Der Server meldete danach zwei fehlende Sollzellen. Der [Versuch](updates.mjs) wurde in getrennten Welten wiederholt. Feste Positionen aus dem Prüfplugin ersetzten die Anreise. Handel, Platzierung und Abbau liefen über den Spieler.

| Beobachtung auf Paper | Vorher | Mit Wolle | Nach Abbau |
| --- | --- | --- | --- |
| B · Pflanzenbeet | Löwenzahn | Luft | Luft |
| B · Pfeilerlicht | Laterne | Laterne | Luft |
| Spielversion · Pflanzenbeet | Löwenzahn | Löwenzahn | Löwenzahn |
| Spielversion · Pfeilerlicht | Ockerfarbenes Froschlicht | Froschlicht | Froschlicht |

[Studio](../../plugins/Studio/Studio.java) setzt die Daten mit `setBlockData(..., false)` ohne den gewöhnlichen Physikdurchlauf. Das ist bei mehrteiligen Konstruktionen nützlich. Der Rückvergleich misst die entstandenen Zustände. Ob sie eine spätere Änderung in der Nachbarschaft überstehen, ist eine andere Frage. Die beiden Vorgänge waren jeweils `serverObserved` für den **Wollblock**. Die beiden Schäden zeigten sich erst in Abfragen der angrenzenden Zellen. Zufällige Blockticks waren bereits abgeschaltet.

[Die eigenständige Prüfung](supports.mjs) fragte mit dem [Laborplugin](probe/Probe.java) alle 82.088 Sollblöcke über Papers `BlockData.isSupported` ab. Bei null Zustandsunterschieden fand sie 16 stehende Laternen ohne Unterlage, vier hängende Moosspitzen unter Laternen, zwölf Grasbüschel, vier Mohnblumen und vier Löwenzahnpflanzen auf unpassendem Untergrund. Die Prüfung umfasst die aktuell geltenden Stützregeln. Sie simuliert keine spätere Kettenreaktion, Feuer oder Wasser.

**Korrektur.** Am Observatorium sitzen nun eingelassene ockerfarbene Leuchten. An den vier Hafenstegen wurde je eine Kette verlängert und die Laterne um einen Block abgesenkt. Die Koi-Inseln erhielten zwölf passende Moosflächen und acht blühende Blätter anstelle ungestützter Grashalme. In Summe änderten sich 44 Zustände, alle ursprünglich belegten Koordinaten blieben erhalten. Der zweite Servercheck ergab **0 von 82.088 instabilen Stellen**. Die gleichen Nachbaraktionen ließen beide Motive intakt. Auch nach der Achterpartie auf der Spielkarte entsprachen sämtliche Zustände einschließlich Luft dem Soll.

### Was ein Agent vor dem ersten Schreibzugriff sehen könnte

Eine [kleine lokale Analyse](prototypes/support.mjs) las die 27 tatsächlich an das MCP gelieferten Teilpläne von B. Der unabhängige Serverbefund enthielt die Positionen aller 40 Fehler. Die folgenden Werte gelten für die 1.820 Laternen, Moosstücke und Pflanzen im Prüfbereich.

| Entscheidung | Erkannt | Fehlalarme | Offen |
| --- | ---: | ---: | ---: |
| Irgendein Nachbar berührt eine Seite | 0 von 40 | 0 | 0 |
| Richtige Stützrichtung, nur auf Luft geprüft | 16 von 40 | 0 | 0 |
| Material und Richtung geprüft, fehlende Pläne als Luft behandelt | 40 von 40 | 266 | 0 |
| Unvollständige Nachbarschaften explizit offenlassen | 36 von 40 | 0 | 270 |
| Alle geplanten Nachbarn einbeziehen | 40 von 40 | 0 | 0 |

Die lokal verwendeten Regeln sind nach der Fehlersuche auf diese Materialgruppen zugeschnitten. Der letzte Wert belegt für diesen Fall die Rekonstruktion des Serverbefunds. Er ist keine Genauigkeitsprognose für andere Bauwerke. Die 45 Quader der späteren Rücklesung schnitten zufällig keine der hier benötigten senkrechten Nachbarschaften. Die 27 Baupläne taten es hingegen an 270 Stellen.

**Werkzeugentwurf.** Eine Bauvorschau sollte Abhängigkeiten über Plangrenzen hinweg auflösen. Ausgegeben werden zunächst die Anzahl problematischer Zellen, die benötigte Richtung, die Zahl unbekannter Nachbarn sowie wenige Beispiele nach Ursache. Bei fehlender Information reicht oft eine zusätzliche Zellschicht. Die genaue Entscheidung mit den Regeln der jeweiligen Spielversion kann ein optionaler Serverprüfer treffen. In einem gewöhnlichen Client ohne diesen Prüfer bleibt sie als Schätzung markiert. Zu einem geprüften Schreibauftrag gehört außerdem eine begrenzte Kontrolle der betroffenen Nachbarzellen, insbesondere an Spielwegen und Stützflächen.

### Die gleiche Karte mit weniger riskanten Zwischenständen

Auch bei der reparierten Spielkarte war in 270 Fällen die Stütze für einen früheren Teilauftrag erst später vorgesehen. Deshalb habe ich dieselben Eingabedateien in zwei frischen Welten aufgebaut. [Der kleine Planer](prototypes/sequence.mjs) ermittelt für die aufgeführten Blockfamilien die Richtung ihrer Stütze und den dazugehörigen Teilplan. Eine gerichtete Kante führt von der Stütze zum abhängigen Plan. Innerhalb einer Insel wird jeweils der erste Auftrag ausgeführt, dessen Abhängigkeiten erfüllt sind. Eine zyklische Abhängigkeit bricht den Versuch ab. Dann wären ein anderer Schnitt oder eine gemeinsame Platzierung erforderlich.

Der [reale Baulauf](build.mjs) ließ Paper nach jedem Schreibvorgang die bereits passenden Zustände prüfen. Die Vorhersagen des Planers lagen vor dem ersten Schreiben vor. Die Spalten zählen Zwischenstände jeweils nach einer vollständigen Platzierung.

| Ausführung | Kernaufrufe | Schreibvorgänge | Zwischenstände mit fehlender Stütze | Größter gleichzeitiger Befund |
| --- | ---: | ---: | ---: | ---: |
| Tiefe Lagen zuerst | 108 | 27 | 11 von 27 | 40 |
| Stützen zuerst | 108 | 27 | 0 von 27 | 0 |

An jedem Hafen meldete der ursprüngliche Aufbau nacheinander 25, 23 und null ungestützte Zellen. Die 23 gehörten bereits zur nächsten Lage. Im Observatorium traten nacheinander 9, 29 und 40 auf. Im zweiten Lauf stimmten ebenfalls alle 27 Vorhersagen. Die identischen Kernkosten in Aufrufen beziehen sich auf Aufnahme, Laden, Platzieren und Vergleichen. Die zusätzliche Instrumentierung benötigte je einen festen Prüfbefehl und einen Logabruf pro Schritt, also **54 zusätzliche Aufrufe je Lauf**. Die geometrische Abnahme mit Neustart und kompletter Rücklesung im zweiten Lauf ergab denselben Hash wie der Aufbau der Spielkarte.

Das ist ein direkt nutzbares Ergebnis für die Aufteilung von Bauwerken. Ein rein nach Zellzahl, Paketgröße und Baurichtung optimierter Schnitt kann unvollständige Zwischenstände erzeugen. Das Umsortieren braucht hier weder weitere Schreibrechte noch größere Pakete. Die Prüfung deckt die Zustände zwischen den Teilaufträgen ab. Über die Reihenfolge einzelner Zellen innerhalb eines Pakets sagt sie nichts aus.

## 7 · Wege, Formen und Materialwahl

<a id="treppe"></a>

### Treppen vom Umgang zur Galerie

Am Nordaufgang scheiterten schon die Ziele in einem, drei und vier Blöcken Höhe mit `NO_KNOWN_PATH`. Für sechs Blöcke Höhe meldeten alle vier Zugänge `DESTINATION_OUT_OF_RANGE`. In einem [reduzierten Laboraufbau](cases.mjs) gelangen die Wege über Halbstufen und Vollblöcke. Die Treppe blieb unpassierbar.

Die [Wegsuche](../../native/navigation.rs) begrenzt den Suchraum in der Höhe auf vier Blöcke und kennt die zwei Auflageflächen einer gerichteten Treppe nicht als begehbare Folge. Einfach die Höhe anzuheben hätte den ersten Fehler nicht behoben. Der [Versuch](prototypes/steps.patch) wertet bei trockenen, geraden unteren Treppen die Form und die Anlaufrichtung aus. Er prüft Körperbreite, Kopffreiheit und Zwischenpositionen. Für nahe Ziele sind acht Blöcke Höhe erlaubt. Der Suchaufwand bleibt begrenzt.

[Der Aufstiegstest](ascent.mjs) bestand mit dem isolierten Patch und nochmals mit den höher aufgelösten Formen. In beiden Durchläufen gelangen alle vier Auf- und vier Abstiege mit `serverObserved` und null gemeldeten Positionskorrekturen. Das deckt weder gewendelte oder nasse Treppen noch Sprünge oder diagonale Kämpfe ab. Nächster Schritt wäre ein gemeinsamer, versionierter Vorrat an Auflageflächen mit getrennten Regeln für Sehen, Stehen und Springen. Fehlende Nachbarzellen müssen die Aussage begrenzen.

<a id="farbe"></a>

### Farbtreue gegen Materialzusammenhang

In der gemessenen Auswahl von `mc_registry` gab es 168 Farbmuster. Sie enthielt 68 der 140 verwendeten Blockarten, entsprechend 61.496 der 82.088 verbauten Blöcke. Zu den Lücken zählen Laternen, Treppen, Kirschlaub und Fichtenstämme. Die Liste der zulässigen Baustoffe ist größer als diese Farbpalette.

[Die Gegenprobe](prototypes/palette.mjs) verglich drei siebenstufige Farbverläufe mit einer dynamischen Optimierung. Jeder nächste Farbpunkt muss auf der Zielachse weiter liegen. Ein Wechsel zwischen Materialfamilien kostet vier Einheiten in der verwendeten OKLab-Skalierung. Das Gewicht ist eine Gestaltungsentscheidung. Angegeben ist die Wurzel des mittleren quadrierten Farbabstands in OKLab × 100.

| Zulässige Familie im Versuch | Familienwechsel vorher → nachher | Farbfehler vorher → nachher |
| --- | ---: | ---: |
| Stein | 4 → 0 | 2,70 → 4,58 |
| Stein und Metall | 5 → 2 | 3,99 → 5,06 |
| Holz und Stein | 5 → 0 | 4,30 → 5,09 |

Die Familie lässt sich einhalten, aber mit messbarer Farbabweichung. Für ein Dach würde ich Familie, Oberfläche und Verwitterungsgrad getrennt vorgeben. Für einen Fels braucht es zusätzlich Helligkeitsverlauf und strukturierte Bereiche statt gleichförmiger Zufallsstreuung. Sinnvoll wären zwei oder drei Alternativen je Materialrolle, mit Musterfläche bei gleichem Licht und ausgewiesenem Farbfehler. Ein einzelner RGB-Wert kann die Stirnseite eines Stamms und seine Rinde nicht zugleich beschreiben.

## 8 · Was erst die Partie sichtbar machte

<a id="decoder"></a>

### Blockierende Protokollfehler

| Erste beobachtete Störung | Ursache und Gegenprobe | Konsequenz |
| --- | --- | --- |
| `mc_lab` meldet nach 120,7 s `START_TIMEOUT` | Das Prüfplugin setzte beim Aktivieren einen bereits aktiven Beobachter voraus. Die Reihenfolge war anders. Eine explizite Laborfreigabe und eine Prüfung auf vorhandene Installation lösten das Problem. | Bei eindeutiger Initialisierungsstörung die erste hilfreiche Ursache liefern. Ein Logtreffer allein darf keine Bereitschaft bestätigen. |
| Leeres Spielerinventar wird unsicher | Nach einem normalen `clear()` im Spiel stieg die Fehlerzahl in der Startansicht auf 55, an der Schmiede auf 72. [Die isolierte Probe](auxiliary.mjs) ohne Spiel erzeugte zwei fehlerhafte Slotmeldungen. | Paper sendet beim Leeren auch die leeren Zusatzplätze 41 und 42. Das Spiel setzt Speicher, Rüstung und Nebenhand einzeln. Der Decoder-Versuch akzeptiert den leeren Sonderfall nur in einem abgegrenzten Versionsbereich. Fehlerzahl 2 → 0, Abgleich `null → true`. |
| Zwei Brückenläufe brechen nach 21 von 24 Blöcken je Spieler mit `STALE_MARKER` ab | Beide Verbindungen endeten mit `entity_position_sync: non-finite double`. Auf Protokoll 777 enthalten absolute Positionen einen Pfadtyp, relative Updates eine gepackte Schrittzahl. Der bisherige Leser interpretierte Positionsbytes an einer falschen Stelle. | [Der Decoder-Versuch](prototypes/codec.patch) liest lineare und gestufte Pfade, prüft Grenzen und veröffentlicht erst den vollständig gelesenen Endpunkt. Danach gelang die Überquerung mit allen acht Spielern. |

Das sind verschiedene Ursachen. Die erste betraf den Testaufbau. Die anderen beiden traten in [Inventar](../../native/inventory.rs) und [Spielpaketen](../../native/play.rs) auf. Für eine Übernahme des Patches fehlen Live-Vergleiche mit den anderen unterstützten Protokollen. In der CI sollten ein kurzer Lauf mit leerem Zusatzplatz, ein absoluter und relativer Bewegungspfad sowie ein abgeschnittener Frame je betroffener Version vor der Spielmatrix laufen.

### Korrekte Käufe, unvollständiges Bild

Der zweite unmittelbar folgende Einkauf schlug im dritten Schritt mit `STALE_WINDOW` fehl. Eine erfolgreiche Mengenkontrolle bedeutet noch kein geschlossenes Menü. Die [Aktionsfolgen](match.mjs) warten seither auf das Schließen und prüfen das Inventar gesondert. Ein parallel geöffnetes Teamdepot überstand zwei konkurrierende Entnahmen und eine identische Wiederholung. Aus zwei plus zwei Gold wurden null plus vier. Der spätere Klick durfte den Bestand nicht vervielfachen.

Ein weiterer Test erwartete bei gleichzeitigen Beitritten den ersten Client im roten Team. Tatsächlich war er blau. [Die Standalone-Prüfung](standalone.mjs) ermittelt das Team jetzt aus Startposition und Spielmeldung. Gruppen mit `together` sind keine geordnete Liste von Ergebnissen.

Der Client sah im HUD `af0` bis `af8`. [Das Spiel](game/Signals.java) setzt dazu benutzerdefinierte Zeilentexte. [Die Auswertung](../../native/signals.rs) hält lediglich Ziel, Besitzer und Zahl fest. In der allgemeinen Menüansicht enthielten die beobachteten Plätze `count`, `display`, `name` und `slot`. Für die Preiszeilen muss ein Agent gezielt `slots` angeben. [Das Inventarwerkzeug](../../native/inventory.rs) besitzt diese Detailansicht bereits. Diese Aufteilung eignet sich auch für benutzerdefinierte HUD-Zeilen.

<a id="runde"></a>

### Acht Verbindungen, eine vollständige Runde

Im [Achterlauf](eight.mjs) wurden 200 Wollblöcke platziert und 100 Wegaktionen ausgeführt. Alle 300 Brückenschritte hatten `serverObserved`. Vier Spieler sammelten je drei Diamanten. Vier entfernte Teammitglieder erhielten die geprüfte Schutzverzauberung. Der Abbau des eigenen Betts war gesperrt. [Die Belagerung](siege.mjs) ergänzte vier temporäre Bettverteidigungen. Danach fielen vier Betten und sieben Spieler schieden nach 70 Angriffsversuchen aus. Rot gewann die vorgegebene Folge. Die Rücksetzung stellte die Sollblöcke wieder her und entfernte die geprüften Brücken. Das Ergebnis ist kein Vorteil für Rot in einem freien Spiel.

| Brückenphase, je 300 bestätigte Schritte | Aufrufe | Eingabetoken | Ergebnistoken | SDK-Antwortbytes |
| --- | ---: | ---: | ---: | ---: |
| Detaillierte Schritte | 13 | 17.850 | 50.772 | 305.144 |
| Kompakte Schritte | 13 | 17.798 | 4.480 | 29.192 |

Kompakt spart in diesem Vergleich 91,2 % der Ergebnistoken. Die Eingabe bleibt fast gleich groß. Die beiden Läufe enthielten jeweils 473 angeforderte Schritte einschließlich einer bewusst identischen Wiederholung. Die erweiterte Belagerung ist ein separater Lauf mit 642 angeforderten Schritten. Eine begrenzte Schablone für wiederholte Gruppen mit Positionen, Spielerbezug und Prüfbedingungen könnte besonders die Eingabe kürzen. Der Server müsste die expandierte Schrittzahl, Befugnisse und Reihenfolge vorab prüfen und weiterhin am ersten Fehler anhalten. Freie Skriptausführung im Werkzeug ist dafür entbehrlich.

<a id="zielen"></a>

### Das Menü öffnet sich, aber hat der Spieler richtig gezielt?

Im [Ladenversuch](counter.mjs) liefen vier Spieler zu Markt, Ausbau und Depot ihrer jeweiligen Hafeninsel. Sie prüften jedes Ziel aus einem und zwei Blöcken horizontalem Abstand mit `look` und `activate`. Das Prüfplugin las den unabhängigen Blockstrahl der Paper-Spielerfigur und den gemeldeten Interaktionspunkt. Die Koordinaten wurden auf Tausendstel Block gerundet. Bei `mc_observe` mit gezielter Slotauswahl waren die Preiszeilen abrufbar. An allen Märkten gelang ein nachgewiesener Wollkauf.

| Merkmal | Ausgangsstand | [Zielversuch](prototypes/aim.patch) |
| --- | ---: | ---: |
| Geprüfte Positionen | 24 | 24 |
| Durch die Ziertreppe verdeckte Blockmitten | 4 | 4 |
| Tatsächlich geöffnete Menüs | 20 | 24 |
| Gemeldete Seite stimmt mit dem Serverstrahl überein | 8 von 20 | 24 von 24 |
| Lokaler Trefferpunkt stimmt bis auf 0,001 je Achse überein | 0 von 20 | 24 von 24 |

Am Markt aus zwei Blöcken Abstand trifft der Blick beispielsweise die Ostseite bei lokalen Koordinaten `[1, 0.78, 0.5]`. Der ursprüngliche Aufruf sendet `[0.5, 1, 0.5]` auf der Oberseite. [`Action::run` und `on_block`](../../native/action.rs) prüfen Reichweite und Material und nehmen beim Aktivieren pauschal die obere Flächenmitte an. Das erfolgreiche Menüereignis mit `observed` beweist die Funktion der Aktion. Die Zielgenauigkeit bleibt ungeprüft.

**Ein architektonisches Detail hatte eine messbare Folge.** Aus einem Block Abstand traf der Blick zur Mitte des Depots in allen Häfen zuerst die Ziertreppe über dem Gold. Im Norden lag der Treffer bei `[2,97,-80]` statt `[2,96,-80]`. Native Kamera und Paper-Strahl stimmten überein. In der Ausgangsversion wurde bei diesen vier Positionen bewusst kein Klick gesendet. Der Versuch mit `aim=true` stoppte alle vier mit `NO_CLEAR_HIT`. Ein Blick zur Vorderseite erreichte danach dasselbe Ziel vom selben Standort aus. Der Entwurf kann die Ziertreppe behalten. In der Spielanleitung steht jetzt, wohin man zielen sollte.

Die eng begrenzte Variante setzt bekannte Luft, einen vollen Zielwürfel und eine eindeutige Fläche voraus. Sie prüft den Blick kurz vor dem Versand nochmals. Die Formauswahl eines Spielclients ist umfangreicher. Aufnahmefunktion und Aktionen sollten künftig dieselben geprüften Blickparameter verwenden. Ein Agent sollte nach Möglichkeit vorab einen sichtbaren und erreichbaren Punkt am konkreten Ziel erfahren.

**Zwei weitere Reibungspunkte.** Beim ersten Sammelversuch wartete der Client auf genau vier Eisen und meldete zuletzt 15. Die Schmiede hatte weiter ausgegeben. In der kontrollierten Wiederholung abseits der Schmiede lagen acht Eisen im Inventar. Beide exakten Prüfungen auf vier liefen in den Timeout. Die optionale Untergrenze `atLeast=true` meldete bei Client und Paper korrekt acht. Exakte Gleichheit bleibt für eine Kaufabrechnung wertvoll. Bei einem zweiten Versuch war `$menu` aus der vorherigen Sequenz nicht mehr gebunden. Der erste Kaufschritt scheiterte mit `MENU_EXPECTATION_REQUIRED`. Die Referenz aus der ohnehin benötigten Detailansicht genügte danach. Eine präzise Beschreibung dieser Gültigkeitsgrenze hätte einen Fehlversuch vermieden.

<a id="wirkung"></a>

### Treffernachweise und Bewegungsphysik

Im [Zweikampf](duel.mjs) gab es zunächst eine Rückkehr mit Bett und anschließend nach Bettverlust ein endgültiges Ausscheiden. **Alle 16 Angriffsergebnisse waren auf Aktionsebene `unconfirmed`.** Die [Schlagfolge](fight.mjs) sendet den Angriff ohne eigene Trefferbedingung. Die [Bedingung für Lebenspunkte](../../native/expect.rs) bezieht sich auf den jeweiligen Spieler, hier wäre das der Angreifer. Der offene Status ist daher korrekt. Gesonderte Paper-Abfragen beim Ziel belegten 14 sinkende Lebenswerte und zwei Übergänge in den Zuschauermodus. Je sieben Schadenereignisse pro Serie deckten die nicht tödlichen Treffer ab. Bei tödlichem Schaden übernimmt das Plugin die Ausscheidungslogik.

Die unabhängige Instrumentierung sah 14 Rückstoßereignisse mit ungefähr 0,400 horizontalem und 0,439 vertikalem Impuls. Bei allen 14 folgenden Positionsprüfungen stand der Getroffene unverändert auf `[0.5, 96, 58.5]`. [Der native Client](../../native/play.rs) führt daraus keine Spielerphysik mit Rückstoßflug aus. Ein Ereignis ist kein Wegnachweis. Aus diesen Kämpfen lässt sich folglich weder auf Rückstoß an Brückenkanten noch auf Angriffszeit unter menschlicher Gegenwehr schließen.

Für den nächsten Test braucht es eine zeitlich begrenzte Ereignisfolge mit Angreifer, Ziel, Zuordnung zur Aktion, Schadensänderung, Bewegung und Quelle. Die Kennung darf keinen Erfolg vortäuschen, wenn mehrere Spieler dasselbe Ziel treffen. Der Abnahmetest vergleicht Impuls und tatsächliche Positionsfolge auf fester Fläche und an einer Kante mit einem autorisierten Spielclient. Wenn der Client keine eigene Physik abbildet, muss das als fehlende Fähigkeit erkennbar sein.

### Langzeitlauf, Zerstörung und Wiederherstellung

- [Zeitversuch](endurance.mjs) über die regulären 16 Spielminuten ohne Beschleunigung. Ein Spieler kehrte nach Trennung mit neuem Marker zurück. Das Zentrum löste den alleinigen Bonus aus. Beide Betthälften waren vor der Grenze bei 14.256 Ticks vorhanden und bei 14.433 verschwunden. Das umschließt den geplanten Tick 14.400. Bei 19.224 Ticks war der Spieler nach dem Unentschieden Zuschauer, bei 19.383 wieder in der Lobby. Im nächsten Spiel fiel die Entscheidung nach abgelaufener Rückkehrfrist.
- [TNT](charge.mjs) verringerte den Bestand von eins auf null. Ein gezündetes Objekt erschien und verschwand. Die gesetzte Wolle verschwand. Glas, das Bett und gleichfarbige ursprüngliche Wolle blieben erhalten. Der geprüfte Ausschnitt entsprach nach dem Reset wieder dem Ausgangszustand. Ob eine Zelle zur Arena gehört, lässt sich an der Blockart allein nicht bestimmen.
- [Axtversuch](maintenance.mjs) gegen einen Stamm und gewachstes Kupfer. Die Regel sperrt den Werkzeugeffekt und lässt die Fläche intakt. Die Kontrollabfrage fand sämtliche 82.088 Sollblöcke.
- [Wiederholte Leerstarts](stability.mjs) deckten eine echte Veränderung des Spielpakets auf. In einem von vier frischen Aufbauten wurde ein Grasblock vor dem Ende des Bauprozesses zu Erde. Der Beobachter protokollierte die Umwandlung. Die korrigierte Fassung stoppt zufällige Blockticks nach dem Belegungstest vor dem ersten Schreiben und prüft das fertige Bauwerk erneut. Vier weitere frische Welten mit je zwei Prüfungen blieben fehlerfrei. Das ist eine positive Gegenprobe mit kleiner Stichprobe.
- [Eigenständige Installation](standalone.mjs) ohne Observer, Studio und Prüfplugin. Die Aktivierung ohne Freigabe wurde verweigert. Mit der vorgesehenen Konfiguration starteten zwei Spieler eine Runde. Aufgabe, Sieg, Rücksetzung und ein weiterer Start nach Serverneustart funktionierten. Diese Prüfung trennt die Laufzeit des Spiels von der Entwicklungsumgebung.

Nach Spiel- und Bewegungstests auf B las ich den gesamten Raum mit dem unveränderten Release erneut aus. Die 45 Quader der [Nachkontrolle](atlas.mjs) enthielten neben den 82.088 Sollblöcken 2.506.031 freie Zellen. Keine Abweichung. Der Hash der rekonstruierten Schematic stimmt in `readback.aftergame` und `readback.atlas2` überein. Das prüft auch versehentlich zurückgelassene Blöcke im Luftraum. Gegenstände, Entitäten und Spielerinventare sind in diesem Raster nicht enthalten.

**Abnahme der Spielversion.** Die gleiche Belagerung auf der korrigierten Karte bestand mit 642 angeforderten Schritten. Die 300 Brückenschritte waren erneut `serverObserved`. Vier Betten fielen, sieben Spieler schieden aus, und die Partie endete mit Rot. Zwei neue Leser mit unverändertem Client erreichten anschließend wieder 2.588.119 von 2.588.119 Zellen ohne Abweichung. `readback.atlas5.digest` stimmt mit `readback.playproof.digest` und dem ausgelieferten Kartenexport überein. Das Spielpaket 1.0.2 startete auch in einer separaten Instanz ohne Testplugins, vor und nach einem Neustart.

<a id="auftrag"></a>

## 9 · Wie ich Tickbridge weiterentwickeln würde

1. **Bestehende Aussagen verlässlich machen.** Zuerst die beiden Decoder und die Sichtbarkeit kaputter Verbindungen korrigieren. Bei einer fehlgeschlagenen Aktion zuerst den ursächlichen Paketfehler nennen, danach den abgeleiteten Markerfehler. Alte und neue Aufzeichnungen pro unterstützter Version im selben Testlauf wiedergeben.
2. **Beobachtung, Entwurf und Schreibrecht trennen.** Eine Aufnahme ist eine kurzlebige Messung, eine Vorlage ein unveränderlicher Entwurf und eine Revision ein gebundener Nachweis für konkrete Änderungen. Nur die letzte Rolle darf einen mutierenden Auftrag legitimieren. Welt, Verbindung, Besitzer, freigegebene Region, vollständiger Ausgangszustand und Ablauf gehören zur Prüfung. Ohne Beleg verweigern. Beim Neustart explizit neu abgleichen.
3. **Vor der Freigabe den Halt prüfen.** Für Stützen, zweiteilige Blöcke und benachbarte Bauelemente erst die geplante Gesamtform auswerten, dann die Schreibreihenfolge bestimmen. Der Nachweis nach dem Bau umfasst auch ausgewählte Veränderungen im Umfeld und eine anschließende Kontrolle.
4. **Den visuellen Arbeitsgang schließen.** Die gleiche freigegebene Geometrie aus Übersichts- und Spielerperspektive ansehen, sich über sichtbare Anteile und fehlende Erfassung informieren und dann nur die betroffene Baugruppe bearbeiten. Kameranamen, Motivbereiche und Wegpunkte gehören zum Entwurf. Die Daten lassen sich in den vorhandenen Modell-, Vergleichs- und Ansichtswerkzeugen nutzen. Ein eigener beliebiger Ausführungsdienst ist dafür unnötig.
5. **Prüfaufwand nach Unsicherheit staffeln.** Für eine vorab kontrollierte Änderung eine kompakte Gleichheitsprüfung und kleine Beispiele. Bei Unterschied gezielt zu den abweichenden Zellen wechseln. Bei einem neuen Weg mit der Kollisionsprognose beginnen, danach tatsächliche Positionen und unabhängige Erscheinung prüfen. Unbestätigte Folgen bleiben offen.
6. **Erfolg am Ergebnis messen.** Als erste gemeinsame Regression würde ich drei Aufgaben festschreiben. Ein unbekanntes Fassadendetail nach der ersten Besichtigung mit einem Konto ändern und zurücknehmen. Eine schlecht sichtbare Ressource verbessern, ohne die benachbarte Silhouette zu verdecken. Eine vollständige Runde nach Wiederverbindung mit vollständiger Rücksetzung belegen. Pro Aufgabe zählen korrekte Endzustände, Abdeckung, Konflikte, Wiederholungen, Zeit, Aufrufe und Kontext. Eine schnellere Fehlentscheidung besteht keinen dieser Tests.

<a id="statistik"></a>

### Einordnung der Zahlen

Gezählt wurde je `tools/call`, auch wenn darin viele Schritte stecken. Die Vergleichstoken verwenden `o200k_base` für die Argumente und eine kompakte Kopie von `structuredContent`. Für die Summe wird je Durchgang addiert und dann das Quantil gebildet. Die vollständige SDK-Ausgabe enthält zusätzlich Text und ggf. Base64-Daten. Bildkosten im Modell, JSON-RPC-Rahmen, Generatorcode, Compiler, externe Dateien und menschliche Entwurfszeit sind keine Bestandteile der Tokenzahlen.

Jeder Zeitvergleich startete mit vier Aufwärmaufgaben. Danach folgten zehn Reihen A–B–B–A. Das ergibt je Versuch 20 Beobachtungen pro Variante. p50 und p95 sind der 10. und 19. sortierte Wert. Bau-, Revisions- und Spielläufe sind einzelne lokale Beobachtungen. Sie tragen keine allgemeine Leistungsprognose. Es gab keine unabhängige Spielergruppe und keinen lizenzierten grafischen Client für diese Abnahme. Die Arena ist ein funktionaler Prototyp. Gleichwertigkeit mit der Spielbalance, Grafik oder Netzwerklast großer öffentlicher Server wurde nicht gemessen.
