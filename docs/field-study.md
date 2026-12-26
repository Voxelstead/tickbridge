[Tickbridge](../README.md) · [Bauanleitung](building.md) · [Messdaten](evidence/field-trials.json) · [Kompatibilität](evidence/studio-matrix.json) · [Nachstellen](../experiments/validation/README.md)

# Vom ersten Blick zur geprüften Änderung

**Ein Agent kann nach der Besichtigung entscheiden, welche Teile eines fertigen Bauwerks er ändern will.** Bei der früheren Asterfall-Revision mussten vor Baubeginn Aussparungen eingeplant und sieben Konten für die Rücknahme reserviert werden. Im neuen Versuch arbeitete **ein Baukonto**. Ein zweiter Spieler prüfte die Änderungen. Nach einer Unterbrechung erkannte Tickbridge die bereits fertigen 1.983 Zellen und setzte die übrigen 1.068 um. Das funktionierte auch auf dem Rückweg.

![Zwei Blickrichtungen nach einer auf die Vorderseite begrenzten Änderung](assets/studio/silkport-after.png)

Die zweite Prüfung entstand unabhängig von Asterfall. Am Luftschiff sollte das Gold aus zwei Anflugrichtungen sichtbar sein. Ein festgelegter Blick von hinten sollte unverändert bleiben. Tickbridge wählte 91 Blöcke, schützte 30 von hinten sichtbare und ließ drei unklare Fälle aus. Ein anderer Spieler bestätigte genau 91 geänderte Zellen, **keinen** geänderten Treffer von hinten und die vollständige Rücknahme. Bei einem Gang über das hintere Deck sah man trotzdem an mehreren Stellen Gold. Im zweiten Versuch schützte Tickbridge deshalb den ganzen Bereich möglicher Augenpositionen. Die acht Kontrollblicke blieben unverändert. [Ansichten vorher, nachher und als Bilddifferenz](building.md#choose-an-edit-from-the-view)

[Versuch](#versuchsaufbau) · [Übersicht](#welche-befunde-sind-belegt) · [Sicht](#sehen-und-entscheiden) · [Bauteile](#formen-und-material) · [Bau](#bauen-und-revidieren) · [Bewegung](#wege-und-bewegung) · [Spiel](#inventar-und-spiel) · [Kosten](#aufwand) · [Grenzen](#grenzen)

### Was ein Bauagent aus diesen Versuchen mitnehmen kann

| Entscheidung | Geeigneter Arbeitsschritt | Geprüftes Ergebnis |
| --- | --- | --- |
| Wirkt die Silhouette aus Spielerhöhe? | Augen, Vordergrund und Ziel gemeinsam erfassen. Erst dann die Kamera auswerten. | Am Nordtor kamen in derselben Projektion 17.047 sichtbare Pixel hinzu. |
| Welche Blöcke darf ich ändern? | Im Bild eine Kontur auswählen und die Gegenseite als Bereich schützen. Bei Unsicherheit die Auswahl verkleinern. | Die Kontur traf dieselben 225 Blöcke in zwei statt 43 Aufrufen. |
| Wie halte ich Varianten einheitlich? | Vorlage und bewusst abweichende Stellen getrennt behandeln. | Bei 20 Bauteilen blieben 1.348 lokale Abweichungen erhalten. |
| Genügt der neue Entwurf zum Spielen? | Halt, Wege und Interaktionen mit der tatsächlichen Spielphysik prüfen. | Der statisch exakte zweite Entwurf hatte 40 ungeeignete Befestigungen. |
| Wo lohnt sich eine Sammelabfrage? | Bei einer gemeinsamen Szene die Ziele zusammen auswerten, bei einer Abweichung gezielt nachsehen. | Für 16 Zielpfade sank der Aufwand von 16 auf einen Aufruf und von 2.104 auf 679 Vergleichstokens. |

## Versuchsaufbau

**Stand vom 26. Dezember 2026.** Die [123 Versuchsberichte](evidence/field-trials.json) enthalten auch frühere Vergleichsfassungen, verworfene Varianten und getrennte Ressourcenmessungen. Die 22 abschließenden Feldläufe, die drei historischen Gegenproben und der vollständige [Live-Test mit 74 Schritten](native-verification.md) verwendeten denselben Windows-Build `82f82cec833e`. Die vollständigen Prüfsummen von Programm und Quellstand stehen in der [Testmatrix](evidence/studio-matrix.json).

Ausgangspunkt waren der [Befundbericht](../experiments/asterfall/BEFUNDE.md), die [archivierten Messwerte](../experiments/asterfall/evidence/study.json), die [Einzelbeobachtungen](../experiments/asterfall/evidence/pairs.json), die Quellrezepte und die [Versuchsvarianten](../experiments/asterfall/prototypes). Die Konsistenzprüfung reproduziert 120 alte Paarmessungen rechnerisch. Der [neue Prüflauf ohne Server](../experiments/validation/README.md#ohne-lokale-testwelt-nachrechnen) verknüpft die gespeicherten Ergebnisse mit den beiden Ansichten des Nordtors und berechnet die Zeitvergleiche erneut. Neue Ergebnisse stammen aus eigenen Aufrufen des Rust-Servers über MCP und aus isolierten Java-Welten. Der [frühere Release](https://github.com/Voxelstead/tickbridge/commit/69c72445a99e18aa2ee49eacab456cffe33c0633) dient als Kontrolle, sofern er dieselbe Aufgabe unterstützt.

| Stand | Aufgabe |
| --- | --- |
| A · 81.948 Blöcke | Ursprünglicher Entwurf vor der gestalterischen Revision |
| B · 82.088 Blöcke | Zweiter Entwurf mit 3.051 Änderungen und 40 mangelhaften Befestigungen. Absichtlich unverändert für die Fehlerprüfung. |
| Spielstand · 82.088 Blöcke | Korrigierte Vorlage. Neuaufbau, Wege, Ladentheke, Achterpartie und Wiederherstellung. |
| Unabhängige Szenen | Wiederholte Gartentore, Pavillon, geschwungener Wal, Leuchtturm mit Steilküste und ein Hafen mit vier Luftschiffen. |

Alle drei historischen Räume umfassen 181 × 79 × 181 Zellen. [Die Vorbereitung](../experiments/validation/input.mjs) prüft ihre gespeicherten Prüfsummen. Eine bestätigte Sollgeometrie, eine Beobachtung eines Spielers und eine Messung des Servers sind drei unterschiedliche Nachweise. Die Endkontrolle liest **alle 2.588.119 Zellen** einschließlich der Luft aus dem Spiel. Sie vergleicht die Welt block- und zustandsgenau, ohne Annahmen für Lücken. Die neun Aufnahmen entstehen nacheinander. Zusätzlich dekodiert ein unabhängiger JS-Leser den Export. In Spielversuchen richtet das Spielplugin den Ausgangszustand ein. In Bauversuchen platziert Tickbridge die Blöcke. Hilfsbefehle setzen definierte Startpositionen und kontrollieren Ergebnisse.

Bei erfolgreich geprüften Bauaufträgen, den Treppenbewegungen und den einzelnen Brückenschritten musste `effect.status` den Wert `serverObserved` erreichen. Bei Szenarien zählt die Kurzfassung diese Schritte unter `counts.serverObserved`. Ein gelesener Chattext hat nur den Status `observed`. Der [Bautest](../experiments/validation/site.mjs) prüft deshalb zusätzlich die Logfolge und die zweite Sicht. Berechnungen an Dateien und Entwürfen bleiben Simulationen.

## Welche Befunde sind belegt?

| Befund | Produktänderung | Gegenprobe |
| --- | --- | --- |
| P0.1 · Defekte Bewegungsframes und unsicheres Inventar | Versionsabhängige Decoder, getrennte Ausrüstungsplätze, atomare Übernahme gültiger Pakete und primäre Fehlerursache | [Wire-Tests](../native/play.rs), [Vanilla](../test/native.mjs) und [Achterpartie](../experiments/validation/round.mjs) |
| P0.2 · Keine nachträgliche Revision | Geprüfte Ausgangszustände, zusammengehörige Belege, Abgleich nach Abbruch, kontrollierte Übergabe beim Neustart | [A → B → A → B](../experiments/validation/site.mjs), [Kapazität](../test/native-capacity.mjs) und [fremde Änderungen](../test/native-revisions.mjs) |
| P0.3 · Fragile Befestigungen | Nachbarbedingungen, Reihenfolge und Paarbildung vor dem Schreiben, anschließende Serverprüfung | 40 bekannte Problemstellen, 270 Abhängigkeiten über Dateigrenzen, [Kleinversuche](../test/anchors.mjs) |
| P1.1 · Kartenmitte verschwindet | Große Szenen, eindeutige Strahlenden, dünne Formen und gemeinsame Sichtmessung | [Vollständige Silhouettenprüfung](../experiments/validation/silhouette.mjs) für 147.456 Pixel |
| P1.2 · Treppen nicht begehbar | Aufstandsfläche, Richtung, Kopffreiheit und Prüfung des bewegten Körpers | Vier Aufstiege und vier Abstiege, vertauschte Treppe und absichtlich zu niedriger Balken |
| P1.3 · Unklare Trefferwirkung | Angreifer und Ziel, Ereignispaar, Folgemessung, tatsächliche Bewegungsfolge | [Doppelangriff](../test/native-lab.mjs), [Bahnvergleich](../test/native-motion.mjs) und vollständige Partie |
| P1.4 · Falsche Blockseite | Gemeinsame Strahlgeometrie für Schätzung, Ausrichtung und Versand | [24 Kundenpositionen](../experiments/validation/counter.mjs) und schmaler Spalt an einer Falltür |
| P1.5 · Bauteil verschiebt sich | Bezugspunkt, Zielmaske, Markierungen, achsentreue Drehung und lokale Änderungen | [Vier Tore](../experiments/validation/gates.mjs), [Orientierung](../experiments/validation/orientation.mjs) und [Varianten](../experiments/validation/locate.mjs) |
| P2 · Aufwand und Materialtreue | Kompakte Routen und Sammelprüfungen, Kalibrierung pro Fläche, geordnete Farbübergänge | Gleiche Wege, Ziele, Bilder und Zustände pro Vergleich. Eingabe und Antwort getrennt gemessen. |

## Sehen und entscheiden

### Welche Blöcke dürfen sich ändern?

**Fehlender Vordergrund war selbst bei vollständig geladenem Ziel ein Problem.** Beim Luftschiff ergab ein zu enger Ausschnitt zunächst 103 ausgewählte Zellen. Der ganze Entwurf lieferte 94. Ein reiner Pixeltest bei Breite 240 ließ zwei Änderungen auf der Rückseite bei Breite 384 durch. Daher meldet die Kamera Augen außerhalb des Ausschnitts und die Eintrittsdistanz. Für den geprüften Live-Versuch enthielt der Ausschnitt von 33 × 26 × 76 auch die Blickpunkte.

Die geschützte Kamera kann eine Zelle nur freigeben, wenn ihre Verdeckung für das gesamte betroffene Volumen geometrisch nachgewiesen ist. Dazu werden Sichtbereiche begrenzt und bei Bedarf räumlich unterteilt. Ist eine Verdeckung ungewiss, bleibt die Zelle ausgespart. Ist das Prüfbudget erschöpft, erscheint `PROTECTION_LIMIT` und es entsteht keine Vorlage. Die [Implementierung](../native/render/camera/extract/shield.rs) orientiert sich am Prinzip der [konservativen Sichtbarkeitsprüfung](https://graphics.cs.yale.edu/publications/conservative-volumetric-visibility-occluder-fusion). Das gilt für die modellierte undurchsichtige Geometrie und die geprüften Kameras.

**Was gilt als Deckung?** Auch nach der ersten geometrischen Korrektur übersah der Schutz sichtbare Änderungen. Hinter einem Glasfenster erreichte ein einzelner Wollblock 196 Pixel in der getrennt berechneten optischen Ansicht. Bei Blättern waren es 51, bei einem Kupfergitter 144. Die Auswahl nahm trotzdem an, ein vollständig belegter Würfel verdecke alles dahinter.

Jetzt zählt ein Würfel nur, wenn seine [Form](../native/render/camera/extract/shield.rs) ihn vollständig ausfüllt **und** der Serverzustand als undurchsichtig ausgewiesen ist. Dazu verwendet Tickbridge die beim [Erzeugen der Versionstabellen](../tools/OutlineProbe.java) abgefragte Eigenschaft `isSolidRender`. Ein Maß für die Weiterleitung von Licht würde bei getöntem Glas in die Irre führen. Im [Gegenversuch](../test/native-design.mjs) schützten sowohl die Rückkamera als auch der Augenbereich den sichtbaren Wollblock hinter allen fünf durchlässigen Flächen. Nur hinter Stein wurde die Änderung freigegeben. Durchsicht und Löcher im Vorschaubild bleiben Näherungen.

**Zwischen den Kameras.** In einem neu gebauten [Kontrollversuch](../test/native-design.mjs) sahen drei Kameras hinter einer Mauer keinen der beiden markierten Blöcke. Ein vierter Standort dazwischen sah durch einen Schlitz 90 Pixel. Für bewegliche Betrachter nimmt `extract.protectFrom` daher einen durchgehenden Bereich von Augenpositionen an. Damit blieb nur der sicher verborgene Block zur Änderung übrig.

Die Idee stammt aus der geometrischen Begrenzung aller [Strahlen zwischen zwei Körpern](https://www.realtimerendering.com/erich/ShaftCulling.pdf#page=1). Zu einem festen Bruchteil der Strecke schneiden alle Verbindungen vom Augenbereich zum Block einen gemeinsamen Quader. Ist dieser vollständig durch nachgewiesene Vollblöcke abgedeckt, ist keine Verbindung frei. Bei Bedarf zerlegt Tickbridge beide Endbereiche. Eine Freigabe erfordert einen Nachweis für jedes Teilstück. Das Verfahren kann brauchbare Änderungen übersehen. Eine nachträgliche Entfernung der verdeckenden Wand erfordert eine neue Prüfung.

**Begehbarer Rückraum am Luftschiff.** [Der Versuch](../experiments/validation/protection.mjs) verglich dieselben 124 Kandidaten. Jede Variante benötigte eine Anfrage. Nach dem Aufwärmen wechselte die Reihenfolge aller drei Varianten, mit 24 Messwerten je Variante. Die Rückprüfung fand getrennt davon an 85 Augenpositionen bei zwei Bildbreiten statt. Ein Fehler im Kontrollblick bedeutet mindestens ein geändertes Pixel beim Umlackieren. Die Varianten decken unterschiedlich große Räume ab.

| Geschützt | Blöcke | Goldpixel vorn | Auffällige Blicke bei 240 / 384 | Tokens p50 | ms p50 / p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Eine feste Ansicht | 91 | 4.884 | 24 / 30 | 563 | 44,23 / 47,71 |
| Sechs feste Ansichten | 87 | 4.668 | 0 / 0 | 1.012 | 112,97 / 123,4 |
| Augenbereich 24 × 5,5 × 9 | 84 | 4.503 | 0 / 0 | 511 | 30,4 / 33,58 |

Die Kontrollblicke sind eine Stichprobe. Die räumliche Absicherung folgt aus der Geometrie. Auf Paper bestätigte der zweite Spieler nach dem zweiten Anstrich 84 geänderte Blöcke und acht unveränderte Rückblicke. Beim ersten Anstrich zeigten sechs dieser Blickrichtungen bis zu 17 veränderte Pixel. Beide Anstriche wurden einzeln rückgängig gemacht.

### Was hinter der Aufnahme fehlt

| Ursprünglicher Ausschnitt · 35 × 19 × 49 | Gesamte Szene · 181 × 79 × 181 |
| --- | --- |
| ![Blick durch das Tor, hinter dem Bett endet die Aufnahme](assets/studio/north-crop.png) | ![Gleicher Blick mit der vorher fehlenden Kuppel in der Mitte](assets/studio/north-scene.png) |

**Blick durch das Nordtor.** Der kleine Ausschnitt war vollständig bekannt. Sein Mittelstrahl verließ ihn bei Z = −37. Mit der ganzen Szene traf er das gewachste Kupfergitter bei `[0,97,80]`. 111.737 Vordergrundpixel blieben identisch, 17.047 kamen hinzu. Die Studie zählte 17.129 zusätzliche Treffer. Eine getrennte Projektion ordnete die Differenz von 82 Pixeln vollständig zwei Kettentypen zu, die zuvor als Würfel erschienen. Auch die beiden früheren Scheintreffer auf exakt berührten Gitterkanten blieben aus.

Die [Strahlverfolgung](../native/ray.rs) durchquert das Gitter in Strahlreihenfolge und setzt bei gleichzeitigem Grenzübertritt die betroffenen Achsen gemeinsam fort. Bekannte leere 8³-Bereiche können übersprungen werden. Für die begrenzten, unveränderlichen Szenen genügt ein kleiner Index. Einen zusätzlichen Volumenbaum müssen die Clients dafür nicht aufbauen. [Amanatides und Woo](https://www.flipcode.com/archives/A%20faster%20voxel%20traversal%20algorithm%20for%20ray%20tracing.pdf#page=1) · [OpenVDB HDDA](https://www.openvdb.org/documentation/doxygen/HDDA_8h.html)

### Wie wird das Ziel am Weg sichtbar?

Der häufigste verdeckende Block bringt beim Entfernen manchmal weniger als der zweithäufigste. Zwei hintereinanderliegende Hindernisse können einzeln wirkungslos sein. [Die Suche](../native/render/camera/uncover.rs) erfasst daher Hindernisketten je Strahl, schützt weitere Zielbereiche und optimiert innerhalb einer begrenzten Vorauswahl. Eine [Teilmengentransformation](https://arxiv.org/abs/cs/0611101) addiert den Gewinn aller vollständig freigelegten Ketten. Bis zu 16 Kandidaten und acht Änderungen bleiben berechenbar. Ausgelassene Pixel, unbekannte Bereiche und tiefere Ketten sind ausgewiesen. Außerhalb dieser Auswahl gibt es keine Optimalitätszusage.

- Am Wegweiser stieg die Sichtbarkeit im geprüften Blick mit vier Änderungen von 2 auf 19 Pixel. Die geschützte Fläche blieb bei 5.926. Vorhersage, Aufnahme und Rückbau stimmten überein. Das ist eine kleine Verbesserung an einem konkreten Blickpunkt. Die Zahl 19 belegt keine allgemeine Lesbarkeit.
- Beim [Gartentor](../test/garden.mjs) ergaben sechs entfernte Blöcke insgesamt 790 sichtbare Pixel gegenüber 322 vorher. Für sechs obere Stufen erreichte die eigene Auswahl 452. Dieselben Stufen an den für Luft gewählten Stellen ergaben 438. Der Agent kann so abwägen, wie viel Substanz er behalten will.
- Auf dem Weg vom Markt zum Luftschiff war die Lampe an 56 von 59 Positionen zu sehen. Die letzten drei lagen im Schatten der Geometrie. Die Auswertung einer zweiten Spieleraufnahme bestätigte Sichtbereiche, Pixelzahlen und vorgeschlagene Freilegung. Ein Agent kann die kritischen Ansichten gezielt nachladen.

**Unabhängige Kontrolle der Auswahl.** Der [Kleinversuch](../experiments/validation/aperture.mjs) baute 18 Varianten einer Fassade mit sechs Hindernissen vor einer goldenen Fläche. Bei höchstens zwei Eingriffen gibt es sechs Einzelblöcke und 15 Paare. Für Luft, obere und untere Stufen entstanden so 1.134 neue Paare von Ansichten, jeweils mit eigenem Modell. In allen 54 Vergleichen stimmten die vorhergesagten Pixelgewinne, die beste mittlere Sichtbarkeit und die dafür kleinste Zahl an Eingriffen mit der vollständigen Suche überein. Bei 22 der 36 Stufenvarianten verbesserte die angepasste Auswahl die Sicht gegenüber der Übernahme der Luftauswahl. Der größte Unterschied betrug 4,72 Prozentpunkte. Bei mehr als 16 Kandidaten begrenzt die Vorauswahl den Suchraum. Für die gesamte Fassade ist dann kein Optimum belegt.

Für Übersichten bewertet die [Winkelsuche](../native/render/camera/orbit.rs) 24 grobe und acht weitere Richtungen. Sie berücksichtigt die schwächste relative Sichtbarkeit, den Mittelwert, die Größe der Motive und unbekannte Flächen. Bei neun Inseln stieg die Pixelzahl des kleinsten Motivs von 2.886 auf 5.146, wenn die Suche die Bildgrenzen an die Geometrie anpasste. Die schwächste relative Sichtbarkeit sank dabei von 98,7 auf 95,7 Prozent. Das ergibt eine reproduzierbare Einstiegsperspektive. Für die Abnahme bleiben Blickwinkel, Ausschnitt, Beleuchtung und Sichtfeld fest. Die Farbdifferenz an Konturen, zusammenhängende Flächen und erste Treffer sind getrennte Größen. Eine reine Pixelzahl kann räumliche Lesbarkeit und gestalterische Qualität nicht entscheiden.

### Die Kompassrose

![Gestaltete Vorderseite und Seitenansicht desselben gewölbten Schilds](assets/studio/compass-day-hd.png)

Ein Gildenwappen soll sich um eine Rundung legen. Die Rückseite soll ihre Farbe behalten. Eine Liste von Weltkoordinaten ist dazu vorab nicht nötig. Für die [erste Farbschicht](../examples/compass.mjs) hat der Agent dieselbe sternförmige Kontur auf drei Wegen in Blöcke übertragen.

- Die Rechteckmethode zerlegt die Kontur in 37 Ausschnitte. Sie kombiniert bis zu sieben Masken vor jedem neuen Zwischenstand.
- Die Punktmethode fordert jeweils bis zu 32 Treffer an. Aus 392 Bildpunkten entstehen 225 verschiedene Zellen in 57 waagerechten Blockreihen. Sie passen in einen Modellauftrag.
- Die [Konturmethode](../native/render/camera/extract.rs) verwendet 16 Punkte pro Umriss. Sie bestimmt die Schnittpunkte mit den Kanten einmal pro Bildzeile nach der [Gerade-Ungerade-Regel](https://www.w3.org/TR/SVG2/painting.html#FillRuleProperty). Ein Aufruf liefert die passende 3D-Maske. Der zweite überträgt sie mit der neuen Farbe auf das Modell.

[Die Kontrolle](../experiments/validation/insignia.mjs) verglich alle 42.527 Zellen mit ihrem Ausgangszustand. Bei Breite 96 änderten die drei Verfahren **dieselben 225 Koordinaten und Blockzustände**. Die Messung beginnt am vorbereiteten Schild und endet nach dem Auftragen. Kontrollen, Katalog und Bilder sind ausgeklammert.

| Methode | Aufrufe | Eingabetokens | Ergebnistokens | Summe |
| --- | ---: | ---: | ---: | ---: |
| Rechteckige Teilansichten | 43 | 7.522 | 9.415 | 16.937 |
| Bildpunkte und Blockreihen | 14 | 8.647 | 28.204 | 36.851 |
| Kontur | 2 | 366 | 353 | 719 |

Die zusätzlichen Konturfelder und die Beschreibung der Auswahl kosten im vollständigen und im Entwurfskatalog jeweils 49 weitere Tokens gegenüber dem Zwischenstand `3424aac27b72`. Beim Spielprofil änderte sich der Katalog nicht. Es kam kein neues Werkzeug hinzu.

**Auf die Auswahl am Rand kommt es an.** Ein einziger Treffer am Rand kann einen ganzen Block umfärben. In einer unabhängigen Ansicht mit Breite 768 zählt der Versuch für jeden Bildpunkt, ob er zum Stern gehören sollte und ob sich sein erster Treffer tatsächlich änderte. Grundlage waren 25.324 gewünschte Pixel und das getrennt dekodierte Differenzbild.

| Entwurfsbreite und Auswahl | Blöcke | Fehlende Pixel | Übermalte Pixel | Fehler gesamt |
| --- | ---: | ---: | ---: | ---: |
| 96 · ab einem Pixel | 225 | 1.782 | 1.890 | 3.672 |
| 384 · ab einem Pixel | 277 | 88 | 6.220 | 6.308 |
| 384 · mindestens 50 % | 217 | 1.772 | 1.308 | 3.080 |
| 384 · 100 % | 161 | 6.804 | 0 | 6.804 |

`minFill:50` verlangt je Ansicht, dass mindestens die Hälfte der sichtbaren Pixel eines Blocks im Umriss liegt. Für eine einzelne Ansicht und unveränderte Geometrie minimiert die Mehrheitsentscheidung die Zahl der anders gefärbten Pixel bei der gewählten Auflösung. Der Messwert oben stammt aus einer zweiten, feineren Abtastung. Das Bild zeigt die anschließende Gestaltung mit acht hellen Facetten und einem Mittelstück. Für die Zahlen zählt nur die erste goldene Schicht.

## Formen und Material

Die [neuen Entwürfe](building.md#try-a-complete-scene) prüfen jeweils eine andere Anforderung. Der Wal wechselt Richtung und Querschnitt. Beim Leuchtturm muss die Treppe zwischen den Wandabsätzen hindurchpassen. Das Dach des [Pavillons](../test/canopy.mjs) hat vier gekrümmte, gemeinsam abschließende Flächen. Diese Fälle brauchen weder eine Weltbearbeitungssprache noch ein frei ausführbares Skript auf dem Server.

| Geometrie | Verfahren | Worauf der Agent achten muss |
| --- | --- | --- |
| Bogen, Ast, Tau | [Bézier-Kurve mit veränderlichem Radius](../native/model/brush.rs). Die Abdeckung zwischen Stützpunkten wird mitgeprüft. | Tangenten, Durchgangshöhe, Stärke und abgeschnittene Enden. |
| Fels, Turm | [Formtreue kubische Hermite-Interpolation](../native/model/brush/loft.rs) von Mittelpunkten und Radien. Wie bei [PCHIP](https://docs.scipy.org/doc/scipy-1.15.1/reference/generated/scipy.interpolate.PchipInterpolator.html) vermeiden begrenzte Steigungen unerwünschtes Überschwingen. Hier bestimmen benachbarte Sekanten die Randsteigungen. | Kontrollringe, Silhouette und zusammenhängende Masse vor der Materialstreuung prüfen. |
| Gebogener Körper | [Transport des Querschnitts entlang eines Polygonzugs](../native/model/brush/loft/path.rs) mit gemeinsamen Schnittebenen. Die Achsen folgen der Biegung. [Diskrete Rahmen](https://www.cs.columbia.edu/cg/rods/) | Die erste Hochrichtung vorgeben. Kurze enge Knicke können den Körper falten. |
| Dach, Segel | [Bézier-Flächennetz](../native/model/brush/sheet.rs). Teilung entlang der konvexen Hülle bis zur konservativen Entscheidung pro Zelle. | An Grenzberührungen sind zusätzliche Zellen möglich. Das Verfahren begrenzt die verbleibende Unsicherheit auf 1/32 Block je Achse. |

Seed, räumliche Skala, Streuung und Masken lassen sich wiederholen. Die Maske bezieht sich auf den vorherigen Zustand des jeweiligen Arbeitsschritts. Eine ausgelassene Zelle lässt den Untergrund unangetastet. Explizite Luft ist ein Ziel und kann eine Löschabsicht ausdrücken.

**Position und Oberfläche.** Das Versetzen des Leuchtturms um [−321, 35, 147] veränderte die Bilder mit Studiolicht. Nach Rückverschiebung stimmten alle 64.925 Zellen überein. Ohne Beleuchtung und Aussparungen waren auch die PNGs an beiden Orten identisch. [Körnung und Blattlücken](../native/render/material.rs) orientieren sich an Weltkoordinaten, damit sich benachbarte Ausschnitte decken. Für einen Bildvergleich mit Beleuchtung bleiben Position und Kamera daher fest.

### Materialfarben und Licht

Von 140 Materialarten im Spielstand sind 68 einzeln gemessen, 20 von verwandten Materialien abgeleitet und 52 geschätzt. Die 52 Schätzungen stellen 18.129 der 82.088 Blöcke. Je nach Blick machen die geschätzten Farben aber 32,6 bis 69,6 Prozent der ersten Treffer aus. Deshalb zählt `mc_survey` das Material nach Volumen, `mc_view` dagegen nach den sichtbaren ersten Treffern. Beide weisen die Herkunft aus.

Der [Palettenvergleich](../native/model/palette.rs) misst Abstände im [Oklab-Farbraum](https://www.w3.org/TR/css-color-4/) × 100. Für eine geordnete Rampe muss jede Stufe in der gewünschten Farbrichtung weiterliegen. Pro Schritt genügen die günstigsten zulässigen Vorgänger insgesamt und je Familie. Die Auswertung braucht nach dem Sortieren keinen Vergleich jedes Vorgängers mit jeder Folgestufe. Bei sieben Stufen und einem Wechselpreis von vier ergab sich folgender Kompromiss.

| Erlaubte Familien | Wechsel vorher → nachher | Farbfehler RMS vorher → nachher |
| --- | --- | --- |
| Stein | 4 → 0 | 2,70 → 4,58 |
| Stein und Metall | 5 → 2 | 3,99 → 5,06 |
| Holz und Stein | 5 → 0 | 4,30 → 5,09 |

Die erste Spalte beschreibt die neue Beschränkung. Der Vergleichswert davor ist die nächste gemessene Farbe ohne Familienfilter. Die Quelle der Muster beeinflusst die Entscheidung. Eigene sRGB-Proben können Oberseite, Flanke und Unterseite kalibrieren. Bei liegenden Säulen und Stämmen drehen sich die Stirnflächen mit. Die [Testfarben](../test/native-swatches.mjs) machen eine falsche Achse im Bild und im gemessenen Kantenkontrast erkennbar. Mit `distinct:"color"` kann ein Agent gleiche Farben aus der Vorschlagsliste entfernen, mit `distinct:"family"` je eine Alternative pro Materialfamilie anfordern.

**Licht.** Die Vorschau trennt illustrative Beleuchtung von numerischem Blocklicht. Ein [Feld mit abgestuften Warteschlangen](../native/light.rs) berücksichtigt Emission, Lichtverlust und Abdeckung der gemeinsamen Fläche. Fehlende Randdaten ergeben eine untere und eine mögliche obere Schranke. Dafür waren die Verfahren zur [Lichtausbreitung in Voxeln](https://0fps.net/2018/02/21/voxel-lighting/) und die [Paper-Messung am Block](https://jd.papermc.io/paper/26.3/org/bukkit/block/Block.html) relevant. In einem geschlossenen Testraum stimmten 15 Messstellen pro Profil mit dem Observer überein. Außerhalb seiner Reichweite blieb die Antwort offen.

## Bauen und revidieren

### Von der Vorlage zur Ausnahme

Das [Clipboard-Modell von WorldEdit](https://worldedit.enginehub.org/en/latest/usage/clipboard/) liefert einen sinnvollen Ausgangspunkt für relative Positionen. Tickbridge führt einen eigenen Drehpunkt und eine separate Zielmaske. Mit `keep` überlebt ein Bauteil innerhalb des laufenden Prozesses das Verdrängen gewöhnlicher Aufnahmen. Der [Sponge-v3-Export](https://github.com/SpongePowered/Schematic-Specification/blob/master/versions/schematic-3.md#metadata-object) kann die Maske und Markierungen in einer optionalen Erweiterung speichern. Ein verändertes oder fehlendes Zusatzfeld wird beim Komponentenimport abgelehnt. Dateien übertragen keine Rechte. Auch der JS-Pfad hat eine [Prüfung des Bezugspunkts](../test/model.test.mjs).

**Welche Drehung ist tatsächlich möglich?** Der erste Tabellenentwurf verlangte für jeden Zustand acht gültige Lagen. Dadurch lehnte er einen Kuchen nach dem ersten Bissen sogar dann ab, wenn eine Spiegelung mit anschließender halber Drehung seine belegte Fläche exakt erhielt. Die [neue Tabelle](../tools/native-shapes.mjs) speichert die beiden Grundoperationen und zusätzlich, für welche Kombinationen die gemessene Kollisions- und Auswahlform passt. Ein Zwischenschritt muss nicht selbst platzierbar sein. Der Client führt nur die geprüfte Gesamtoperation aus.

`mc_survey` meldet bei `format:"orientation"` die gemeinsamen zulässigen Winkel, eingeschränkte Zustände und das erste lokale Beispiel. Die Suche überspringt ungeeignete Richtungen und nennt sie in `skipped`. Eine explizit angeforderte unzulässige Transformation scheitert vor dem Einsetzen. Unter 19.474 zugelassenen Studio-Zuständen auf 26.3 fehlt für 118 eine verlässliche statische Kollisionsform, vor allem bei Shulker-Kisten und Gerüsten. Für 146 sind einige Lagen möglich. Die Abnahme bestätigte alle 134.622 nichttrivialen Transformationen, 320 mehr als mit der ersten Tabelle. Bei 60.676 prüfte sie auch die Blickrichtung und gegebenenfalls die Seite. 10.952 Ergebnisse wichen von Papers Zustandsbezeichnung ab. Davon ergab die Paper-Transformation in 9.952 Fällen eine andere Kollisionsform als die geometrische Vorgabe. Bei den übrigen 1.000 genügt die Kollisionsform allein nicht zur Unterscheidung.

Eine Umkehrprobe alleine kann zweimal denselben Fehler machen. Deshalb prüft der [Vergleich](../experiments/validation/orientation.mjs) die Form unabhängig über die Volumenüberdeckung. Bei Laubstreu und [Blüten](https://www.minecraft.net/en-us/article/minecraft-java-edition-1-21-5) prüft er zusätzlich alle 48 Zustände in jeder der acht Lagen. Eine Spiegelung kehrt die Reihenfolge der belegten Viertel um. Die Vorschau unterscheidet nun das offene Viertel von der rechteckigen Interaktionsfläche. Diese Prüfung belegt weder Texturtreue noch die Funktion von Blockentitäten.

Fehlt die Vorlage, kann der Agent einen charakteristischen Ausschnitt lösen, gedrehte und gespiegelte Kopien suchen und Ausnahmen angeben. [Die Suche](../native/model/instances/search.rs) verwendet bei größerem Aufwand seltene Merkmale als Filter. Jeder Kandidat wird anschließend vollständig gegen die Zielmaske geprüft. Ein unbekannter Zielblock verhindert den Treffer. Die [Änderung](../native/model/instances.rs) greift nur an den ausgewählten Positionen. Abweichende Sonderfälle bleiben erhalten. Im Versuch fand der Agent alle 20 Vorkommen von fünf Bauteilen. Die gemeinsame Überarbeitung änderte 12.644 Zellen und bewahrte 1.348 lokale Abweichungen im Änderungsbereich. Eine zweite Berechnung bestätigte die komplette Geometrie nach 23 Kernaufrufen.

### Halt vor und nach dem Schreiben

Eine perfekte Blockliste kann nach dem ersten Nachbarupdate auseinanderfallen. Im historischen Entwurf B stimmten alle gespeicherten Zustände. Trotzdem waren 40 Details falsch befestigt. Die [statische Prüfung](../native/support.rs) fand die 40 Stellen in den vollständigen Daten. Bei der Zusammensetzung aus 27 Plänen erkannte sie 270 Abhängigkeiten über Plangrenzen hinweg, die der angelieferten Reihenfolge widersprachen. Im korrigierten Entwurf meldete sie keine dieser Schwachstellen mehr.

- Der [Datenaufbau](../tools/OutlineProbe.java) erhebt Umriss, Kollisionsform, Tragfähigkeit der Flächen, Licht und Physik pro Version. Abfragen, die eine echte Umgebung erfordern, bekommen keinen erfundenen Nachbarn. [Mehrere mögliche Stützen](../native/support/conditions.rs) sind Alternativen. Eine neue Stütze kann vor dem Entzug der alten nötig sein, auch wenn der getragene Block unverändert bleibt.
- Zusammengehörige Änderungen wie zwei Bett- oder Türhälften bleiben in einem Paket. Stützen gehen ihrer Last voraus. Beim Abbau kehrt sich die Abhängigkeit um. Der [Paketplaner](../native/studio/layout.rs) prüft Zellen, Palette, räumliche Ausdehnung und Bytebudget. Die [Regionsaufteilung](../native/model/delta.rs) bewertet Schnittpositionen mit vorab akkumulierten Grenzen, ähnlich der [Aufteilung räumlicher Hüllkörper](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies).
- Auf Paper prüft [Studio](../plugins/Studio/Studio.java) im strengen Modus den installierten Zustand, Paare, Schwerkraft und zuvor gehaltene Nachbarn. Eine Verletzung führt zum Versuch, dieses Paket zurückzunehmen. Das Ergebnis kennzeichnet den Erfolg der Rücknahme. Hintergrund sind die Grenzen von [BlockData.isSupported](https://jd.papermc.io/paper/26.3/org/bukkit/block/data/BlockData.html) und [BlockPhysicsEvent](https://jd.papermc.io/paper/26.3/org/bukkit/event/block/BlockPhysicsEvent.html). Auch danach sind Spielhandlungen und erneutes Lesen nötig.

### Wer darf an welcher Stelle weitermachen?

1. Eine **Aufnahme** bindet Geometrie an Position, Quelle und Zeit. Ein **Entwurf** darf Geometrie simulieren, vergleichen und gezielt ändern. Das **Schreibrecht** liegt ausschließlich beim dafür freigegebenen Labor.
2. Der Agent prüft die geänderten Positionen und Zustände einschließlich der Löschungen. Ein Digest bindet die ausgewählte Änderung. Der Server prüft jede betroffene Ausgangszelle, die zulässigen Materialien, die Nähe, geladene Chunks, Spielerkollisionen und bei Ersetzung oder Rücknahme den Eigentumsnachweis. Ein fremder Goldblock wurde erhalten, die betroffene Änderung verweigert.
3. [Die Standortwahl](../native/model/delta/visits.rs) kombiniert Reichweite und Abhängigkeiten. Im Beispiel reichen vier Haltepositionen für sieben Regionen. Bei erschöpftem Suchbudget meldet der Planer die fehlende Minimalitätsgarantie. Er prüft keine tatsächlich gelaufene Verbindung zwischen allen Positionen. Diese wird separat getestet.
4. Eine Gruppe enthält bis zu 32 einzeln geprüfte Pakete. Die Vorabprüfung summiert auch den Platzbedarf im Eigentumsregister. Bei Unterbrechung kann ein Teil bereits bestätigt sein. Eine identische Wiederholung liefert das bekannte Ergebnis. Der nächste Auftrag beginnt mit einem Zustandsvergleich.
5. Die Belege leben unabhängig vom Aufnahme-Cache. Der Server begrenzt den Verlauf auf 64 Pakete und 131.072 Änderungen. Für eine Wiederverwendung desselben Modells ist der jeweils zurückgegebene Rücknahmebeleg maßgeblich. Eine unvollständige Gruppe lässt sich nicht mehr als vollständig zurücknehmen. Eine absichtliche [Übergabe](../plugins/Studio/Transfer.java) beim kontrollierten Neustart bleibt auf dasselbe betreute Labor beschränkt.

Der Wiederanlauf wurde mit absichtlich instabilem historischem Material getestet, um den alten Fall exakt zu reproduzieren. Dieser Versuch erlaubte die fehlenden Befestigungen ausdrücklich. Die Neuaufbauten der Spielfassung liefen mit strenger Prüfung. Nach dem gewöhnlichen Neustart bestand die Welt weiter. Alte Schreibrechte konnten nicht wiederverwendet werden.

## Wege und Bewegung

**Treppen.** Ein Zielblock kann tragfähig sein und trotzdem auf dem Weg dorthin den Spielerkörper schneiden. [Die Suche](../native/navigation.rs) prüft den Stand auf der Fläche, Richtung des Aufstiegs, freien Kopfraum, Kollisionsverlauf und verbleibende Schritte. Die [Geometrie](../native/collision.rs) stammt aus den Kollisionsformen des jeweiligen Protokolls. Beim Abstieg vom Leuchtturm erkannte ein zu hoher Prüfpunkt fälschlich ein Hindernis. Die Freiraumprüfung bezieht sich jetzt auf die richtige Landung. Der echte Auf- und Abstieg gelang über je 51 Wegpunkte. Für die Bauabnahme der Spielfassung wurden alle vier Treppen in beiden Richtungen und drei zusätzliche Routen ohne Positionskorrekturen geprüft.

**Brücken.** Ein Weg mit möglichst wenig Baumaterial kann länger sein. Für ebene Lücken minimiert die [Planung](../native/navigation/plan.rs) zuerst die Zahl fehlender Auflager, danach die Schritte. Eine Suche kann bis zu 16 Ziele bedienen. Alle 40 Kontrollstrecken stimmten in Länge und Materialaufwand mit der getrennten Berechnung überein. Das ist eine Planungshilfe. Beim tatsächlichen Bauen prüft `aim:"edge"` den Kontakt mit der Standfläche und zielt auf die erreichbare Seitenfläche. Jede Platzierung erhält einen eigenen Nachweis.

### Wie ein letzter Schritt verloren ging

Beim vollständigen Versionslauf blieb ein Spieler auf Vanilla 1.21.9 nach einem Sprung um 0,024424 Blöcke über dem Absatz. Beim erneuten Anmelden war die vorletzte Position gespeichert. Der nächste sichere Weg scheiterte mit `UNSAFE_START`.

[Im gezielten Versuch](../experiments/validation/departure.mjs) hielt ein lokaler Zwischenserver alle ausgehenden Bytes des letzten Schritts zurück. Er lieferte sie 200, 260 oder 320 ms nach Beginn des Abmeldens in korrekter Reihenfolge aus. Die alte und die neue Version wechselten sich ab. Gemessen wurde der Abstand beim erneuten Anmelden, mit und ohne neun zusätzliche Clientticks vor dem Abmelden. Als Erfolg zählt eine Abweichung unter einem Millionstel Block.

| Vanilla | Alt, sofort | Alt, 9 Ticks | Neu, sofort | Neu, 9 Ticks | Neu, Dauer in ms | Abbruch in ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1.20.5 | 0 / 6 | 1 / 6 | 6 / 6 | 6 / 6 | 205–331 | 757 |
| 1.21.9 | 0 / 6 | 0 / 6 | 6 / 6 | 6 / 6 | 244–351 | 756 |
| 26.4.1 | 0 / 6 | 0 / 6 | 6 / 6 | 6 / 6 | 239–348 | 764 |

Der frühere Release erreichte in einem von 36 Versuchen die Zielposition, die neue Fassung in allen 36. Zwei erste Prüfläufe auf 1.21.9 und 26.4.1 scheiterten schon bei der Kontrollversion im Zwischenspeicher vor der Zustellung. Ein erzwungener TCP-Reset reproduzierte dort den Verlust bereits gepufferter Bytes. Der ursprüngliche Fehler protokollierte die Socket-Ursache nicht. Nachdem der Puffer die Verbindung zum Server unabhängig vom Client offen hielt, bestanden die [drei Kontrollen](../experiments/validation/relay.mjs). Die Tabelle enthält ausschließlich die danach vollständig wiederholten Versuche.

Eine kurze Wartezeit kann bei einem Paketstau verstreichen, bevor der Server die Bewegung erhält. Auch die Antwort auf einen Ping kann schon vom Netzwerkthread kommen. Nach einer lokal geschätzten Bewegung verwendet `mc_session` beim Abmelden eine neuere Beobachtung des Paper-Spielthreads. Fehlt sie, fordert der Client einmal die [Statistik](https://mappings.dev/1.21.9/net/minecraft/network/protocol/game/ServerboundClientCommandPacket%24Action.html) an und verwirft den Inhalt. Auf den geprüften Vanilla-Servern geht die Anfrage durch den Spielthread.

Bei einer Verzögerung von 1.200 ms brach der Client diese zusätzliche Wartezeit nach nominell 750 ms ab und meldete `noReply`. Selbst eine eingetroffene Statistik kann unaufgefordert sein. Die gespeicherte Position wurde erst beim erneuten Anmelden geprüft. `effect.status` blieb bis zur unabhängigen Kontrolle `unconfirmed`. Auf den Paper-Profilen prüft der [Bewegungstest](../test/native-motion.mjs) zusätzlich, dass nach einer passenden Beobachtung die Anfrage entfällt.

### Wo der Rückstoß endet

Im alten Zweikampf wurden 14 Impulse protokolliert. Keine der 14 nachfolgenden Abfragen sah eine Bewegung des Ziels. Der Client berücksichtigt jetzt die vom Server gelieferten Geschwindigkeiten, Bremseffekte, Schwerkraft, Bodenkontakt, Stufen und Rückprall. Ein Hindernis kann die Bewegung abschneiden. Bei unbekannter Geometrie, Korrektur oder nicht unterstützter Physik hat die Vermutung des Clients keinen Vorrang. Die Zeitsteuerung läuft im Spielclient. Der Agent muss keine einzelnen Bewegungsframes senden.

Die relevanten Parameter unterscheiden sich nach Protokoll und Oberfläche. Verwendet wurden die konkreten Pakete, die lokal vorbereiteten Server und die [Paper-Attribute](https://jd.papermc.io/paper/26.3/org/bukkit/attribute/Attribute.html). Die unabhängige [Bewegungsprüfung](../test/native-motion.mjs) gibt einem [Mannequin](https://www.minecraft.net/en-us/article/minecraft-java-edition-1-21-9) auf gleicher Geometrie denselben Impuls. Paper integriert die Referenzbahn selbst. Auf Schleim gab es 122 gesendete Schritte und 120 unterschiedliche Referenzmessungen bei Unterdrückung aufeinanderfolgender Duplikate. Ein früher Zwischenstand des Observers beendete die Aufzeichnung nach 64 Ticks. Ein Vergleich allein über den gemeinsamen Anfang und die Endposition konnte Fehler an den späteren Wendepunkten übersehen.

Der neue Test behält Wiederholungen und Kontakte bei. Er prüft sämtliche **gesendeten** Schritte gegen die Referenz und alle **gemessenen** Serverpositionen gegen beide Bahnen. Die Abfolge muss stimmen. Die Zeitpunkte müssen nicht gleich sein.

In einem Zwischenstand las der Observer die Position einmal pro Servertick. Auf Paper 26.1.2 deckten diese Messungen unter Last nur 214 der 240 Referenzpunkte im Abstand von höchstens 0,005 Block ab. Mehrere Bewegungen können in denselben Servertick fallen. Der Observer liest nun die Position auf dem Server beim [Ende eines Client-Ticks](https://jd.papermc.io/paper/26.3/io/papermc/paper/event/packet/ClientTickEndEvent.html) und kennzeichnet ergänzende periodische Messungen. Der Client liefert dabei nur den Anlass für die Abfrage. Er bestimmt weder die gemessene Position noch den Zeitpunkt, zu dem der Server einen Stillstand feststellt. Bei 24 Bahnen auf den drei Paper-Profilen hatten 896 von 896 Referenzpunkten einen Servermesspunkt im Abstand von höchstens 0,005 Block. 130 Messungen teilten ihren Servertick mit dem vorherigen Messpunkt. Behält man je Servertick nur die letzte dieser Messungen, sinkt die Abdeckung im selben Datensatz auf 861 Referenzpunkte. Die größte Abweichung der gesendeten Bahn zur Referenz betrug höchstens 0,000120 Block. Die Endpunkte lagen höchstens 0,000082 Block auseinander. Ein Server-Mannequin hat keine menschliche Eingabe. Auch die neuen Aufzeichnungen sind begrenzt. Ein neuer Impuls kann die vorige Bahn ablösen.

**Wann ein richtiger Endpunkt täuscht.** Die genauere Messung zeigte nach einem Teleport immer dieselbe Abweichung auf geradem Boden. In den geprüften Paper-Builds gibt es in `ServerGamePacketListenerImpl.handleMovePlayer` eine Schwelle von 1/16 Block für die Ortsänderung des [Bewegungsereignisses](https://jd.papermc.io/paper/26.4.1/org/bukkit/event/player/PlayerMoveEvent.html). Wenn der letzte Ereignisort und die tatsächliche vorherige Position auseinanderliegen, kann der Zweig für `justTeleported` die Methode vor der Übernahme des Ziels verlassen. Diese Einordnung beruht auf dem lokal geprüften Servercode und dem Wechselversuch. Sie sagt nichts über andere Serverimplementierungen aus.

Nach einem Teleport fehlte jeweils die 13. der 16 gesendeten Positionen. Nach dem normalen Fußweg zum selben Ausgangspunkt war sie vorhanden. Die Endpunkte waren gleich. Die [Kontrolle](../test/native-motion.mjs) stellt diese Abfolge auf allen drei Profilen nach, getrennt von den acht regulären Bahnen pro Profil. Das erste abweichende Ereignisziel lag 0,02786 Block neben der Messung am Ende des empfangenen Client-Ticks. `moveMismatches` und `firstMismatch` bewahren diesen Befund auch in der gekürzten Antwort. Tickbridge sendet keine zusätzliche Bewegung, um das Serververhalten zu überschreiben.

Für die Kurzfassung wählt [Tickbridge](../native/motion/trace.rs) reale Punkte mit der größten Abweichung von der [zeitabhängigen Interpolation](https://research.utwente.nl/files/172850095/meratnia_new.pdf#page=5). Auf dem Server dient bei mehreren Messungen pro Tick die Reihenfolge der Messpunkte als Zeitachse. So bleibt auch eine deutliche Geschwindigkeitsänderung auf gerader Strecke erkennbar. Die Antwort nennt die Anzahl der ursprünglichen Messpunkte und den größten verbleibenden Abstand in Blöcken. Im Schleimversuch auf Paper 26.3 umfasste die Serverbahn 151 Messungen (9.030 Bytes als kompaktes JSON). Die Standardausgabe behielt 64 Punkte mit 0,072 Block maximaler Abweichung. Acht Punkte brauchten nur 412 Bytes, wichen aber um bis zu 0,585 Block ab. Für die Kollisionsprüfung ist deshalb die vollständige Bahn über `motionSamples:160` sinnvoll.

### Wem lässt sich ein Treffer zuordnen?

Tickbridge verknüpft den Angriff mit einem bestimmten Ziel. Ein Trefferereignis, ein Impuls und eine Lebensänderung sind einzeln unzureichend. Der [Observer](../plugins/Observer/Observer.java) bindet das Ereignispaar an die beteiligten Spieler und liest den späteren Gesundheitswert und Spielmodus. Mehrere Schäden oder Heilungen im offenen Fenster verhindern eine eindeutige Zuweisung. Bei einem absichtlichen Doppelangriff lieferte der Test `AMBIGUOUS_EVENT`.

Das Spielplugin kann einen tödlichen Treffer abfangen und den Spieler in den Zuschauermodus setzen. Die Auswertung trennt diesen Übergang von einer normalen Schadenswirkung. [Paper-Knockback](https://jd.papermc.io/paper/26.3/io/papermc/paper/event/entity/EntityKnockbackEvent.html) und [Geschwindigkeit](https://jd.papermc.io/paper/26.3/org/bukkit/event/player/PlayerVelocityEvent.html) dienen dabei als unterschiedliche Beobachtungen.

## Inventar und Spiel

### Was die Protokollfehler verdeckten

Beim alten Brückenlauf brachen zwei Verbindungen nach 21 von 24 Blöcken pro Spieler ab. Hinter `STALE_MARKER` steckte eine verschobene Leseposition in `entity_position_sync`. Der Versuchsdecoder für 26.3 genügte noch nicht für die nächste Version. Auch in 26.4.1 musste ein weiteres Feld für den Beginn gestufter Pfade gelesen werden. Der [Decoder](../native/play.rs) behandelt absolute und relative Pfade getrennt, prüft Grenzen sowie das Ende des Frames und übernimmt erst dann den Zustand. Ein späterer Folgefehler kann die bekannte Ursache als `CONNECTION_LOST` mit `detail` und `consequence` melden.

Bei gleichzeitiger Anmeldung auf Paper war ein fester Zeitaufschub unzuverlässig. Auf einem ausgelasteten Server konnte die Bestätigung noch im selben Servertick eintreffen. Der [Verbindungsaufbau](../native/client.rs) liest die eingehenden Daten weiter und wartet möglichst auf die Startspalte oder den Abschluss der ersten Chunk-Gruppe. Für Server, die auf die Bestätigung warten, gibt es eine feste Obergrenze. Im [Paralleltest](../test/native-lab.mjs) auf einem bereits laufenden Paper-26.3-Server bestätigten alle 64 Ankünfte in acht Gruppen die erwarteten Chunks ohne zeitgesteuerten Ersatz. Die Wartezeit bis zur Bestätigung lag im Median bei 218 Millisekunden und im 95. Perzentil bei 401 Millisekunden. Die Positionen wichen bei der Kontrolle um weniger als 0,01 Block voneinander ab. Der Server meldete keine überhöhte Bewegungsgeschwindigkeit. Für Fehler bei der Plugin-Aktivierung liefert der [Laborstart](../native/lab.rs) eine Diagnose des laufenden Starts. Eine Logzeile allein kann keine Bereitschaft bestätigen.

### Inventar ist mehr als ein Zähler

- Die Zusatzplätze für Körper und Sattel werden ab Protokoll 771 separat verarbeitet. Leere und belegte Zusatzplätze sind kein Grund, den gesamten Spielerbestand zu verwerfen. Ein geschlossener Container, eine laufende Cursoränderung und ein unbekanntes Item bleiben unterschiedliche Fälle. Grundlage waren Paketproben und der Versionsvergleich [1.21.5](https://mappings.dev/1.21.5/net/minecraft/world/entity/player/Inventory.html) und [1.21.6](https://mappings.dev/1.21.6/net/minecraft/world/entity/player/Inventory.html).
- Während eines offenen Menüs werden gemeinsame Speicherplätze aktuell gehalten. Ein echter Kontrollversuch mit belegter Nebenhand scheiterte zunächst in sechs von zehn Wiederholungen durch scheinbar veraltete Menüs. Identische Nebenhanddaten lösen jetzt keinen künstlichen Wechsel aus. Die zehn Wiederholungen nach der Korrektur blieben fehlerfrei. Der [Labortest](../test/native-lab.mjs) behält diesen Fall sowie die Übernahme eines belegten Cursors bei.

**Wohin geht der Gegenstand beim Schließen?** Der Cursor gehört zum jeweiligen Fenster. Im ersten Kontrolllauf mit Vanilla 26.3 kehrten beim Schließen zwei Smaragde ins Inventar zurück. Der Server meldete beide auf Platz 0 der Schnellleiste, der Client zeigte sie noch 16 Ticks später zusätzlich am Cursor. Beim umgekehrten Versuch meldete er nach der Rückkehr aus einer Truhe einen leeren Cursor, obwohl sich vier Goldblöcke ablegen ließen.

Der [neue Spieltest](../test/native.mjs) prüft beide Richtungen. Bei lokalem Schließen mit belegtem Cursor bleibt die nächste Klickreferenz gesperrt, bis der Fensterwechsel belegt ist. Es wird kein Zielplatz geraten.

Auf Paper prüft [der Labortest](../test/native-lab.mjs) die tatsächliche Rückgabe von drei Amethystscherben bis auf den Platz im Spielerinventar. Der neue [Observer](../plugins/Observer/Observer.java) liest auf Wunsch den [Stapel der aktiven Ansicht](https://jd.papermc.io/paper/26.3/org/bukkit/entity/HumanEntity.html#getItemOnCursor()) gemeinsam mit den festen Spielerplätzen. `paper_all` prüfte das Schließereignis, den leeren Cursor, drei Scherben auf Platz 37 und den Lagerbestand in einer Antwort. `mc_snapshot` lieferte davor und danach beide Positionen zusammen. Ein eigener Abgleich mit Version 2.3 ließ die Zahlenplätze weiterhin zu und lehnte beide Cursorabfragen mit `OBSERVER_UPGRADE_REQUIRED` ab.

Ein absichtlich beschädigtes Schließpaket löste eine Fehlermeldung aus und hinterließ zunächst trotzdem ein scheinbar bestätigtes Schließen. Nach der Korrektur sperrt ein verlorener Fensterbezug den Klick und die Bestätigung. Neue Daten zu den eigenen Inventarplätzen stellen nur diesen Teil des Wissens wieder her. [Der Regressionstest](../native/expect.rs) belegt die Erholung sowohl mit zeitlich passender Paper-Beobachtung als auch nach einer neuen gültigen Fensterfolge.

Bei laufender Ressourcenausgabe ist `atLeast:true` sinnvoll. Für Abbuchung und Restbestand bleibt die exakte Prüfung wichtig. `paper_slot` prüft Platz, Gegenstand und auf Wunsch Anzahl und aktive Verzauberungen gegen beide Quellen. Eine vorbereitete `$menu`-Referenz gilt innerhalb derselben Sequenz. Für eine neue Sequenz ist eine aktuelle Referenz nötig.

### Treffer am Verkaufstresen

Am Verkaufstresen hatten zuvor acht von 20 gemeldeten Seiten und kein übermittelter Punkt dem Serverstrahl entsprochen. Nun stimmten bei 24 Kontakten Seite und Zielpunkt innerhalb von 0,001 Block mit der Servermessung überein. Vier zusätzliche verdeckte Zugriffe wurden abgewiesen. Als acht Gegenstände statt der geforderten vier vorlagen, liefen beide exakten Abfragen erwartungsgemäß ins Zeitlimit. Beide Mindestabfragen bestätigten acht.

Die [Zielwahl](../native/aim.rs) prüft sichtbare Teile der Form. Ein fester Satz mittiger Proben verfehlte eine schmale Öffnung mit 486 sichtbaren von 2.652 projizierten Pixeln. Eine begrenzte geometrische Aufteilung der Fläche fand den freien Kontakt. Das Vorgehen nutzt den Gedanken der [Strahlenbündel](https://my.eng.utah.edu/~cs6965/papers/p119-heckbert.pdf#page=2). Bei unklarer Sicht wird kein Erfolg behauptet.

### Ganze Partie

Jede [Partie](../experiments/validation/round.mjs) umfasst acht Clients. Nach einem Verbindungswechsel musste ein Spieler mit dem neuen Marker weiterspielen. Die parallele Entnahme aus dem Depot und eine identische Wiederholung durften kein zusätzliches Gold erzeugen. Bei der Brücke wurden alle 200 Seitenplatzierungen und alle 200 Schritte einzeln überprüft. Der Lauf prüfte zudem 16 Rüstungsplätze, ihre aktiven Verzauberungen, die Sperre am eigenen Bett und vier Durchbrüche.

Bei jeweils 70 Angriffen ergaben sich 63 Fälle mit sinkender Gesundheit und messbarer Bewegung sowie sieben Ausscheidungen. Der nächste Angriff wartete auf die Prüfung des Ziels. Alle Läufe endeten mit dem Sieg desselben Teams und einem vollständigen Reset. Die Tabellenwerte zählen den gesamten Versuch einschließlich der Prüfschritte. Eingabe, Antwort und Summe sind [geschätzte Tokens](#aufwand). Die letzten beiden Spalten zählen die Teilmengen der Aufrufe für Brücke und Kampf. Mehrere Läufe sind als Spannweite angegeben.

| Ablauf | Läufe | Aufrufe | Eingabe | Antwort | Summe | Brücke | Kampf |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Einzelprüfungen | 2 | 318 | 52.126–52.132 | 68.339–69.137 | 120.471–121.263 | 26 | 191 |
| Spieler gemeinsam abfragen | 2 | 242 | 51.566–51.582 | 65.259–65.851 | 116.825–117.433 | 26 | 115 |
| Wege und Prüfungen in Szenarien, Marker vollständig | 2 | 139 | 21.883–21.894 | 45.435–45.696 | 67.318–67.590 | 5 | 58 |
| Zusätzlich vorhandene Marker referenzieren | 2 | 139 | 22.388–22.399 | 35.095–35.188 | 57.494–57.576 | 5 | 58 |

Der Vergleich isoliert die Kosten der Arbeitsweise in derselben Rust-Fassung. Der alte Release brach vor dem Ende der Partie ab. Gemeinsame Leser sparen Aufrufe. Der Tokenverbrauch sinkt vor allem, wenn wiederholte Schritte entfallen und der Agent die nächste Entscheidung anhand einer kompakten Probe treffen kann. In der kürzesten Fassung nutzten jeweils 84 Aufrufe einen bereits geprüften Markersatz. Beim ersten beteiligten Schritt prüft der Server für jeden Spieler, ob dieser Satz noch gilt. Die eigentliche Spielzeit bleibt durch Serverticks und Bewegungen bestimmt. Die Tabelle trifft keine Aussage über höhere TPS.

Zwei erwartete Ablehnungen alter Marker gehören in jedem Lauf zur Prüfung. Sie erfolgen nach absichtlich ausgelösten Verbindungswechseln. Beim abschließenden Vergleich waren alle 82.088 Sollblöcke und die übrigen 2.506.031 Luftzellen wiederhergestellt. Das Zellraster enthält weder Spielerinventare noch frei bewegliche Objekte. Dafür dienen eigene Prüfungen.

### Weitere Tests aus der Studie

Für drei zusätzliche Gegenproben wurde eine isolierte Kopie mit den ursprünglichen Skripten und zwei Spielern verwendet. Beim [Axttest](../experiments/asterfall/maintenance.mjs) blieben Fichtenstamm und gewachstes Kupfer erhalten. Die Abnahme aller 82.088 Sollblöcke meldete keinen Fehler. Beim [Sprengtest](../experiments/asterfall/charge.mjs) verschwand die Wolle. Beide Betthälften, Boden und Glas blieben erhalten. Diese beiden Versuche prüfen Schutzregeln des Spielplugins mit Tickbridge.

Im regulären [Zeitversuch](../experiments/asterfall/endurance.mjs) der 16-Minuten-Partie meldete keine der 25 Proben einen Inventarfehler. Beide Betthälften des beobachteten Bettes waren bei Tick 14.256 vorhanden und bei der nächsten Probe bei Tick 14.433 verschwunden. Nach dem Unentschieden war der Spieler bei Tick 19.224 Zuschauer und bei Tick 19.383 wieder im Abenteuermodus. Auch die Rückkehr nach einer Trennung, der Abbruch und der Sieg nach Ablauf der weiteren Rückkehrfrist wurden geprüft. Es gab eine gemessene Positionskorrektur beim Wechsel in die Lobby. Die Zeitwerte begrenzen Intervalle. Der genaue Tick eines Wechsels lässt sich aus ihnen nicht bestimmen.

## Aufwand

**Was zählt?** Gezählt wird ein MCP-Werkzeugaufruf unabhängig von der Anzahl seiner Teilschritte. Die Tokenschätzung addiert Argumente und einmal `structuredContent` als kompaktes JSON in `o200k_base`. Die Tabellen nennen jeweils die Messgröße und die Zusammenfassung pro Durchgang. Für Perzentile wird der Rang aufgerundet. Bei gerader Anzahl bezeichnet der Median damit den kleineren der beiden mittleren Werte. Katalog, Rahmen der RPC-Nachricht, Bilder, Quelldateien, Vorbereitungszeit und tatsächliche Abrechnung des Modells werden getrennt betrachtet. Die [Aufrufe und Kontrollen](../experiments/validation/README.md) lassen sich einzeln nachstellen. Die [Messdatei](evidence/field-trials.json) ordnet jede Messung über `binary` dem entsprechenden Release-Build in `binaries` zu.

### Bauen mit der richtigen Granularität

Der [Live-Vergleich](../experiments/validation/gates.mjs) umfasst vier gedrehte Tore mit einer örtlichen Änderung. Das eingebaute Ergebnis war über 28.350 Zellen identisch, davon 1.244 gesetzte Blöcke. Vier getrennte Rezepte kosteten acht Aufrufe und 13.618 Tokens. Eine Vorlage mit einzelnen Platzierungen kam auf neun Aufrufe und 5.201 Tokens. Dieselbe Vorlage mit vier Stempeln in einem Entwurf und gemeinsamer Ausführung kam einschließlich der Vorlagenerstellung auf drei Aufrufe und 3.709 Tokens. Die unabhängige Messung und der Rückbau folgten jeweils separat.

| Verfahren für die 82.088 Blöcke | Aufrufe | Eingabe | Antwort | Summe |
| --- | ---: | ---: | ---: | ---: |
| 27 Einzelpläne und getrennte Zweitprüfung | 92 | 5.970 | 14.154 | 20.124 |
| 27 Einzelpläne mit integrierter Zweitprüfung | 65 | 5.002 | 11.918 | 16.920 |
| 12 Pläne und 15 zusätzliche Platzierungen mit Varianten | 70 | 8.428 | 11.980 | 20.408 |
| Eine Gesamtdatei, getrennte Zweitprüfung | 58 | 4.503 | 10.626 | 15.129 |
| Gesamtdatei, integrierte Zweitprüfung | 43 | 4.018 | 9.335 | 13.353 |
| Zusätzlich die geprüfte Gruppe direkt bauen | 28 | 3.217 | 6.863 | 10.080 |

Der direkte Lauf mit anschließender Prüfung des Wegweisers brauchte für den Aufbau ebenfalls 28 Aufrufe mit insgesamt 10.154 geschätzten Tokens. Der Aufbau umfasste 15 bestätigte Gruppen, 26 Serverpakete und neun feste Standorte. Die Kosten umfassen den Kern des Bauvorgangs ab bereitgestellten Dateien. Die Kosten der abschließenden Weltprüfung stehen separat. Die verkleinerte Zahl der Vorlagendateien erhöhte hier den Kommunikationsaufwand. Vorlagen lohnen sich vor allem beim Gestalten und Überarbeiten. Für eine fertig vorbereitete, mehrfach unverändert zu bauende Karte ist die Gesamtdatei günstiger.

Bei einer Revision gibt es weiterhin Gründe für einzelne Beobachtungen. Ein umstrittener Zustand soll sichtbar bleiben. Für unstrittige Zustände darf die zweite Sicht im selben Aufruf geprüft werden. Der Vergleich umfasst jeweils die gleiche Anzahl geänderter Zellen.

| Abschnitt des Wechsels | Änderungen | Getrennt · Aufrufe / Tokens | Integriert · Aufrufe / Tokens |
| --- | ---: | ---: | ---: |
| A → B bis zur Unterbrechung | 1.983 | 21 / 5.576 | 16 / 4.927 |
| Weiter nach der Unterbrechung | 1.068 | 23 / 6.039 | 21 / 5.919 |
| B → A | 3.051 | 28 / 7.059 | 21 / 6.478 |
| A → B erneut | 3.051 | 28 / 7.070 | 21 / 6.463 |

Für den abschließenden vollständigen Vergleich nach einem Neustart genügten im Vergleich mit den 27 Plänen drei Aufrufe und 1.125 Tokens gegenüber 20 und 3.460. Die neun Aufnahmen bleiben erhalten. `mc_scenario` bündelt Anreise und Erfassung. Bei einer Lücke oder einem Widerspruch bleibt die Diagnose pro Aufnahme verfügbar.

### Entwurfsarbeit über MCP

Die ersten drei Aufgaben vergleichen den früheren Release mit dem neuen. Bei den letzten beiden werden getrennte und gebündelte Aufrufe **desselben neuen Clients** verglichen. Für jede Aufgabe wurden die Kontrollwerte verglichen. Nach vier Aufwärmaufgaben folgten zehn Reihen A–B–B–A.

| Aufgabe und vorausgesetzte Gleichheit | Aufrufe A → B | Tokens p50 A → B | Millisekunden A · p50 / p95 | Millisekunden B · p50 / p95 |
| --- | ---: | ---: | ---: | ---: |
| Vier versetzte Tore, identische Geometrie | 1 → 1 | 2.947 → 252 | 1,665 / 2,184 | 0,531 / 0,605 |
| Vier Ansichten, identische RGB-Werte | 4 → 1 | 624 → 374 | 27,389 / 28,255 | 23,332 / 24,386 |
| 16 Bildpunkte, gleiche Treffer und Lücken | 16 → 1 | 3.012 → 1.211 | 111,852 / 118,280 | 0,610 / 0,788 |
| 59 Standorte zum selben Motiv | 9 → 1 | 9.043 → 282 | 237,850 / 252,152 | 2,791 / 3,473 |
| 16 Zielpfade in einer großen Szene | 16 → 1 | 2.104 → 679 | 4,897 / 6,132 | 1,080 / 1,291 |

Die erste Zeile setzt die Vorlage in B voraus. Ihr einmaliger Aufbau kostete 1 Aufruf mit 805 Tokens. Bei der Punktabfrage entfielen 116.544 Bytes PNG-Bilddaten. Bildkosten sind in der Tokenspalte nicht enthalten. Beim Wegvergleich wurden nur die relevanten Bildbereiche geprüft. Wer die Ansichten selbst braucht, fordert Bilder zusätzlich an.

Für die fünf Aufgaben gab es 100 benachbarte Paare, jeweils A–B und B–A. In 100 Paaren war B schneller. Die einmalige Erstellung der Vorlage dauerte in diesem Lauf 2,783 Millisekunden. Mit diesem Aufwand und dem gemessenen Median der ersten Zeile ergab sich für einen einmaligen Entwurf der Tore eine um 1,649 Millisekunden höhere Dauer als beim Einreichen der vollständigen Geometrie. Die Rohwerte in `us` sind je Aufgabe in der gemessenen A–B–B–A-Reihenfolge gespeichert.

Für 16 Ziele in einer Szene von 256 × 64 × 256 Zellen wurden außerdem zwei Zwischenstände des Rust-Clients verglichen. Der erste reservierte für jedes Ziel Platz für die Wegkosten und die Vorgänger jeder Zelle. [Die neue Suche](../native/navigation/search.rs) reserviert Seiten für je 128 Zellen erst beim Erstkontakt, merkt sich auch nicht begehbare Standorte und verwirft die Daten mit der Anfrage. Das entspricht dem Grundgedanken einer [Suche ohne Vollinitialisierung](https://www.boost.org/doc/libs/latest/libs/graph/doc/astar_search.html).

Die Weglisten beider Stände hatten denselben Prüfwert. Das gebündelte Ergebnis dauerte im Median 70,97 gegenüber 1,34 Millisekunden. Das 95. Perzentil lag bei 80,12 und 1,63 Millisekunden.

Auch die erste Seitenverwaltung reservierte noch rund 250 KiB an Zeigern pro Ziel. Ein zweistufiges Verzeichnis beginnt in diesem Versuch mit weniger als 2 KiB. Beim zweiten Paarvergleich mit demselben Prüfwert sank der Median von 2,35 auf 1,06 Millisekunden und das 95. Perzentil von 4,48 auf 1,23. Die beiden Kontrollmediane der ersten Seitenverwaltung zeigen auch die Streuung zwischen Testreihen. Eine kürzere Messung bei einem Umweg ist dadurch nicht garantiert.

### Kleine Kamerabilder

Beim [Kameravergleich](../test/native-render.mjs) mussten sowohl die PNG-Prüfsummen als auch die Treffer in der Bildmitte für alle Wiederholungen und beide Programme übereinstimmen. Vier Modelle, drei Blickrichtungen und elf Bilder pro Kombination ergeben 132 Bilder pro Prozess. Der erste Paarlauf ergab für die neue Fassung **7,3 Prozent mehr Bearbeitungszeit**. Die beiden alten Prozesse benötigten zusammen 2.456,2 ms, die beiden neuen 2.634,6 ms. Daher wurde die Messung mit umgekehrter Startreihenfolge wiederholt.

Alle acht Reihen einschließlich der ersten umfassen insgesamt 4.224 Bilder. Die Reihenfolge wechselte zwischen A–B–B–A und B–A–A–B. A ist der frühere Release, B der neue. Der Median der summierten Serverzeit je Programmpaar lag für A bei 2.439,1 ms und für B bei 2.012,6 ms. In sieben der acht Reihen war B schneller. Die Tabelle zeigt für jede Ansicht die Mediane der acht SDK-Perzentile. Das erste Bild jeder Serie zählt nur in der Gesamtzeit des Servers mit.

| Szene | Millisekunden A · p50 / p95 | Millisekunden B · p50 / p95 |
| --- | ---: | ---: |
| Turm schräg von oben | 34,908 / 36,166 | 24,727 / 25,787 |
| Turm von der Seite | 30,161 / 31,062 | 22,256 / 23,398 |
| Turm von innen | 15,761 / 16,807 | 12,260 / 13,219 |
| Fläche schräg von oben | 5,434 / 6,496 | 5,670 / 6,508 |
| Fläche von der Seite | 3,730 / 4,346 | 4,574 / 5,403 |
| Fläche von innen | 2,336 / 2,954 | 2,683 / 3,306 |
| Quader schräg von oben | 7,829 / 9,179 | 7,519 / 8,521 |
| Quader von der Seite | 4,845 / 5,889 | 5,461 / 6,559 |
| Quader von innen | 5,190 / 5,966 | 5,455 / 6,234 |
| Leere schräg von oben | 2,428 / 3,157 | 2,681 / 3,736 |
| Leere seitlich | 1,364 / 1,961 | 2,089 / 2,584 |
| Leere von innen | 1,332 / 1,974 | 0,553 / 0,779 |

Die größte Beschleunigung dieser Serie trat am Turm auf. Auf der einfachen Fläche waren alle drei Blickrichtungen langsamer. Eine pauschale Beschleunigung jeder Kamerafahrt lässt sich daraus nicht ableiten.

Ein früherer Vergleich zweier Zwischenstände (`6274c30dafb1` und `61420d00145f`) isoliert die [Wiederverwendung der Flächenfarbe](../native/render/camera.rs). Die Kamera merkt sich bei einfacher Beleuchtung für jede der sechs Seiten die letzte Berechnung. Die summierte Bearbeitungszeit sank im selben Ablauf von 2.221,1 auf 2.020,5 Millisekunden. Das Zwischenergebnis lebt nur während des Renderns.

### Wege und Ausschnitte in der geladenen Welt

Die [Weltabfragen](../test/native-queries.mjs) liefen in acht frischen Vanilla-Welten auf 26.4.1. Die Welt wurde nach der Vorbereitung eingefroren. Alle 102.400 Messungen ergaben die jeweils erwartete Wegfolge oder Palette. Jeder der 32 Clientprozesse führte je Aufgabe fünf Aufwärmaufrufe und anschließend 400 Messungen aus. Der frühere Release A und die getestete Fassung B starteten abwechselnd in der Reihenfolge A–B–B–A oder B–A–A–B.

Die SDK-Spalten zeigen den Median der acht Messreihen für das jeweilige Perzentil. Ein Wert einer Reihe beruht auf 800 Messungen. Für die Serverzeit zählt der Median der 16 Mittelwerte je Prozess. Die letzte Spalte zählt die Welten, in denen B schneller war. Links steht der SDK-Median, rechts die mittlere Serverzeit beider Prozesse zusammen.

| Aufgabe | SDK · ms A · p50 / p95 | SDK · ms B · p50 / p95 | Server · µs A / B | B schneller · SDK / Server |
| --- | ---: | ---: | ---: | ---: |
| Ebene, kurz | 0,261 / 0,411 | 0,239 / 0,413 | 37,3 / 27,8 | 5 / 8 |
| Halbstufe | 0,245 / 0,403 | 0,273 / 0,447 | 57,0 / 75,0 | 4 / 2 |
| Anstieg | 0,263 / 0,408 | 0,274 / 0,441 | 65,4 / 87,9 | 4 / 1 |
| Umweg um eine Mauer | 0,517 / 0,853 | 0,544 / 0,872 | 342,2 / 351,0 | 2 / 3 |
| Ebene, weit | 0,266 / 0,410 | 0,202 / 0,365 | 89,4 / 47,4 | 8 / 8 |
| 16 × 8 × 16 Zellen | 0,245 / 0,397 | 0,248 / 0,400 | 70,8 / 70,6 | 4 / 5 |
| 32 × 12 × 32 Zellen | 0,296 / 0,469 | 0,292 / 0,455 | 117,2 / 113,3 | 4 / 7 |
| 64 × 16 × 64 Zellen | 0,523 / 0,778 | 0,500 / 0,754 | 338,8 / 316,1 | 8 / 8 |

Der längere ebene Weg war in allen acht Welten schneller. Die Berechnung der Halbstufe und des Anstiegs war trotz der verbesserten Zugriffe im Server teurer als beim früheren Release. Der Unterschied wird beim vollständigen MCP-Aufruf kleiner. Bei diesen beiden Aufgaben war der neue Aufbau dann in jeweils vier Welten schneller.

Ein separater Vorversuch verglich den früheren Git-Stand mit der unmittelbar vor dem neuen Spaltenzugriff gebauten Fassung `988f719716cf`. Die Zeiten schwankten stark. In zwei Prozessen dieses Zwischenstands dauerte die Prüfung der Halbstufe im Mittel 187,5 beziehungsweise 82,7 µs. Bei der Mauer waren es 703,7 und 401,5 µs. Darum folgen für beide Vergleiche je acht Welten mit wechselnder Startreihenfolge.

**Wie oft muss ein Schritt die Chunk-Spalte suchen?** Die Kollisionsprüfung eines einzelnen Schritts liest oft mehrfach dieselbe Spalte, unter anderem an den Füßen und am Kopf. Bei einem Gang über eine Chunk-Ecke kann der Körper vier Spalten gleichzeitig berühren. Ein verwandtes Prinzip verwendet der [ValueAccessor von OpenVDB](https://www.openvdb.org/documentation/doxygen/ValueAccessor_8h.html) für benachbarte Voxel eines Baums. Im vorhandenen Spaltenraster genügen dem [Leser](../native/world.rs) vier kurzlebige Verweise vom Typ [`Cell`](https://doc.rust-lang.org/std/cell/struct.Cell.html). Die niederwertigen Bits der beiden Koordinaten wählen den Speicherplatz. Die vollständigen Koordinaten entscheiden, ob er noch passt.

Die Verweise gelten nur während des unveränderlichen Zugriffs auf diese Welt. Nach einem Blockupdate, Entladen oder Wechsel der Welt kann kein alter Verweis weiterverwendet werden. Es gibt keine Kopie der Blöcke und keine zeitliche Toleranz. [Bewegungen](../native/navigation.rs), [Impulse](../native/motion.rs) und [Zweitprüfungen](../native/region/reader.rs) untersuchen weiterhin alle nötigen Positionen.

Für die [getrennte Gegenprobe](../experiments/validation/README.md#weltzugriffe-und-kontrollfassung) diente derselbe Zwischenstand als A. Der einzige Unterschied zu B war der Zugriff auf benachbarte Zellen und seine Verwendung. Für die 102.400 Messungen dieser Reihe entstanden acht weitere Welten. Die Laufzeiten des separaten Vorversuchs stehen außerhalb beider Tabellen.

| Aufgabe | SDK · ms A · p50 / p95 | SDK · ms B · p50 / p95 | Server · µs A / B | B schneller · SDK / Server |
| --- | ---: | ---: | ---: | ---: |
| Ebene, kurz | 0,244 / 0,421 | 0,229 / 0,397 | 38,3 / 26,1 | 4 / 8 |
| Halbstufe | 0,288 / 0,446 | 0,283 / 0,437 | 78,8 / 72,6 | 4 / 4 |
| Anstieg | 0,285 / 0,458 | 0,267 / 0,422 | 94,8 / 84,4 | 4 / 4 |
| Umweg um eine Mauer | 0,589 / 0,854 | 0,531 / 0,826 | 398,2 / 343,3 | 7 / 7 |
| Ebene, weit | 0,256 / 0,427 | 0,205 / 0,359 | 95,6 / 47,7 | 8 / 8 |
| 16 × 8 × 16 Zellen | 0,252 / 0,405 | 0,251 / 0,409 | 71,2 / 71,3 | 6 / 4 |
| 32 × 12 × 32 Zellen | 0,285 / 0,459 | 0,289 / 0,455 | 114,1 / 111,6 | 4 / 5 |
| 64 × 16 × 64 Zellen | 0,497 / 0,736 | 0,495 / 0,751 | 318,1 / 318,1 | 3 / 3 |

Auf der längeren ebenen Strecke fiel die mittlere Serverzeit in allen acht Welten niedriger aus. Beim Umweg war die Zeit im Server in sieben Welten niedriger. Für das SDK waren es ebenfalls sieben. Die Halbstufe und der Anstieg zeigen nur in vier von acht Welten einen Vorteil. Die separat gelesenen Quader nutzen bereits zusammenhängende Abschnitte einer Spalte. Dort war kein vergleichbarer Gewinn zu erwarten. Die Windows-Datei wuchs durch diese Änderung um 2.048 Bytes.

Im [Wechsel zwischen entfernten Standorten](../test/native-stream.mjs) erkannte der Reisende in 160 Durchgängen den Verlust der Sicht auf einen Block und nach der Rückkehr jeweils die richtige Änderung. Der zweite Spieler behielt den Ort im Blick. Während der Abwesenheit blieb der Vergleich ausdrücklich unentschieden. Für den reisenden Spieler wurden 9.888 empfangene Chunk-Spalten gezählt. Pro Spieler waren in den Stichproben höchstens 117 gleichzeitig geladen.

### Kurze Wege und gleichzeitige Anfragen

Eine Suche mit nur sechs untersuchten Standorten ließ sich schneller berechnen als an einen Arbeitsthread übergeben. Deshalb durfte eine [Versuchsvariante](../experiments/validation/README.md#übergabe-kurzer-wegsuchen) in kleinen Ausschnitten bis zu zwölf Positionen im aufrufenden Thread untersuchen. Für längere Suchen gingen die offenen Kandidaten, die bisherigen Kosten und das verbleibende Budget an den Hintergrundthread. Selbst nach einer Pause an jedem Knoten stimmten auf 128 Hindernisfeldern Weg, Ablehnung und Anzahl der untersuchten Knoten überein.

In acht weiteren Welten veränderte sich die mittlere Serverzeit für die Halbstufe von 69,0 auf 35,3 µs und für den Anstieg von 85,3 auf 48,3 µs. Beim Umweg waren es 347,9 und 363,4 µs. Die über MCP gemessenen Mediane für die beiden kurzen Höhenwechsel sanken um 32 und 46 µs. Dieselben Wege benötigten in beiden Fassungen 17, 26 und 142 Bewegungsticks.

Wie schnell erfährt der Agent gleichzeitig, ob ein Spieler noch verbunden ist? Auf mehrere parallele Weganfragen folgte unmittelbar ein `mc_status`. Die Tabelle enthält Millisekunden für p50 und p95, jeweils den Median aus acht Reihen zu 200 Messungen je Fassung. A ist das Verhalten im getesteten Produkt, B die Versuchsfassung.

| Gleichzeitige Abfragen | Wege A | Wege B | Status A | Status B |
| --- | ---: | ---: | ---: | ---: |
| 4 kurze Wege | 0,641 / 0,982 | 0,645 / 0,992 | 0,406 / 0,722 | 0,533 / 0,842 |
| 16 kurze Wege | 1,905 / 2,704 | 1,800 / 2,583 | 1,210 / 1,882 | 1,218 / 2,041 |
| 12 kurze Wege, 4 Umwege | 2,492 / 3,495 | 2,412 / 3,355 | 1,534 / 2,302 | 1,522 / 2,381 |

Bei vier kurzen Wegen wartete die Statusabfrage in allen acht Welten länger. Bei 16 kurzen Wegen verbesserte sich die Zeit für die ganze Gruppe. In der separaten Ressourcenreihe lag der Median der CPU-Zeit pro Prozess bei 2.156,3 und 1.906,3 ms, der Arbeitssatz am Ende bei 12,18 und 11,79 MiB. Der Arbeitssatz ist eine Stichprobe. Die Windows-Datei der Versuchsfassung war 13.312 Bytes größer.

**Die Übergabe bleibt im Produkt erhalten.** Einzelne Treppenwege sparen durch die Variante nur einen Bruchteil einer Millisekunde. Dafür blockiert die zusätzliche Arbeit auch Anfragen anderer Art und benötigt einen unterbrechbaren Suchzustand. Für die kurze Antwortzeit anderer Aufgaben ist die [Trennung der Rechenarbeit](https://docs.rs/tokio/latest/tokio/task/fn.spawn_blocking.html) in diesem Fall wertvoller.

### Große Vorschauen

Bei vier Unterpixeln je Bildpunkt teilt Tickbridge die normale Farbausgabe ab 131.072 Pixeln auf bis zu vier Threads auf. Jeder bearbeitet getrennte Streifen im selben Bildpuffer. Die Messung im Zentrum jedes Pixels bleibt davon unabhängig. Der [Vergleich](../test/native-render.mjs) nutzt zwei Builds desselben Quellstands. Im Kontrollprogramm ist nur die parallele Ausgabe abgeschaltet. Für jede Szene und jeden Prozess zählt die erste Ansicht zum Aufwärmen. Danach folgen zehn Messungen. Die Reihenfolge A–B–B–A liefert je Szene 20 Werte pro Variante. Für alle 132 Aufrufe stimmen Bild und Zielpunkt überein.

| Szene | Seriell · ms p50 / p95 | Parallel · ms p50 / p95 | CPU für zehn Bilder · s A / B |
| --- | ---: | ---: | ---: |
| Hafen | 1.522 / 1.599 | 619 / 640 | 15,2 / 17,4 |
| Leuchtturm | 1.626 / 1.698 | 625 / 645 | 16,3 / 17,7 |
| Wal | 1.098 / 1.273 | 420 / 439 | 11,0 / 11,8 |

Die im Server aufsummierte Dauer einschließlich der ersten Bilder betrug 94,6 Sekunden seriell und 36,3 Sekunden parallel. CPU-Zeit ist die Summe über alle Threads. Die Werte rechts sind Mittelwerte der beiden Zehnerserien. Nach einer Serie lagen die gemessenen Arbeitssätze des Rust-Prozesses zwischen 14,3 und 19,2 MiB. Das sind Stichproben, keine Höchstwerte während der Berechnung.

### Was kostet eine Gruppenprüfung?

Beim ersten [Mehrspielervergleich](../test/native-batch.mjs) stieg der Median von 0,676 auf 0,925 ms. In sechs von acht Welten war der neue Zwischenstand langsamer. Das ließ sich nicht allein mit der Startreihenfolge erklären.

- Die Liste der Schritte lag bereits als JSON vor. Die neue [Verarbeitung](../native/scenario.rs) entnimmt die Liste direkt und verarbeitet jeden Eintrag einmal. Die Routendaten belegen nur während der Auflösung ihrer Vorlage zusätzlichen Platz.
- Die nächste Gruppe beginnt erst, wenn alle Teilnehmer der vorherigen fertig sind. Eine leere [Warteschlange](https://github.com/rust-lang/futures-rs/blob/master/futures-util/src/stream/futures_unordered/mod.rs) kann wieder befüllt werden. Ein Test mit versetzten Spieleruhren prüft, dass ein bereits vergangener Tick kein zweites Mal zählt. Wer zuerst fertig wird, verändert die Reihenfolge der Ergebnisse nicht.
- Bei einer reinen Bedingung ohne Marker entfällt die vorläufige Kopie der Sitzung. Die Ausgabe übernimmt die gemessenen Daten und die endgültigen Sitzungsmarker direkt. Abbruch, Konflikt und abgelaufene Wiederholung bleiben Teil des Tests.

**Angeforderter Speicher für einen Aufruf mit ausführlicher Antwort.** Der [isolierte Versuch](../experiments/validation/allocations.rs) verwendet zwei vorbereitete Spielerzustände, zwölf Paare und 24 Prüfungen. Nach 32 Aufwärmaufrufen folgt der Median aus 512 neuen Aufträgen.

| Stand | Anforderungen | Größenänderungen | Bytes |
| --- | ---: | ---: | ---: |
| Früher | 891 | 38 | 250.663 |
| Zwischenstand | 941 | 41 | 352.103 |
| Neu | 659 | 35 | 220.415 |

Gegenüber dem Zwischenstand wurden 37,4 Prozent weniger Bytes angefordert, gegenüber der ursprünglichen Git-Fassung 12,1 Prozent. Die Summe enthält kurzlebige Objekte. [Der Messaufbau](../experiments/validation/README.md#gruppen-und-speicher) schließt Argument, Wiederholungsschutz, beide Antwortformate und ihre Serialisierung ein. Er misst weder den maximalen Speicherbedarf noch die Dauer auf dem Server. Der Testzähler bleibt außerhalb des Projekts.

<details>
<summary>Zusätzliche Kontrollwerte für kleine Anfragen und Kurzantworten</summary>

Jeweils Anzahl der Anforderungen / Größenänderungen / angeforderte Bytes nach demselben Verfahren.

| Prüfungen | Früher | Zwischenstand | Neu |
| --- | ---: | ---: | ---: |
| 2 · ausführlich | 127 / 11 / 27.561 | 133 / 11 / 36.881 | 99 / 12 / 27.103 |
| 2 · kurz | 129 / 8 / 26.047 | 135 / 8 / 35.367 | 99 / 9 / 25.577 |
| 24 · kurz | 915 / 28 / 228.317 | 965 / 31 / 329.757 | 659 / 25 / 197.925 |

Bei zwei Prüfungen und ausführlicher Antwort sinkt die Zahl der Anforderungen von 127 auf 99. Die Zahl der Größenänderungen steigt von 11 auf 12. Der größte Unterschied bei den Bytes entsteht bei den langen Gruppen. Für die Zählung kam Rust 1.100.1 auf Windows x64 zum Einsatz. Miri war auf der installierten stabilen Toolchain nicht verfügbar. Im Produkt bleibt eigener `unsafe`-Code durch den Compiler verboten.

</details>

**Live auf Vanilla 26.4.1.** Drei getrennte Reihen mit je acht frischen Welten. Die frühere Fassung trägt die Prüfsumme `8982e529f4e8`, der Zwischenstand `2070599c1e6d`, die neue Fassung `82f82cec833e`. Je Welt starteten nacheinander vier Prozesse. Die Folgen A–B–B–A und B–A–A–B wechselten sich ab. Nach dem Aufwärmen prüfte jeder Prozess 512 Gruppen mit je 24 Bedingungen für zwei Spieler, danach 64 identische Wiederholungen des letzten Auftrags.

| Reihe und Stand | Gruppe in ms p50 / p95 | Wiederholung in ms p50 / p95 | Server in µs neu / wiederholt | CPU für 512 Gruppen in ms | RSS in MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 · Früher | 0,698 / 1,107 | 0,505 / 0,822 | – | 312,5 | 10,93 |
| 1 · Zwischenstand | 0,831 / 1,325 | 0,549 / 0,779 | – | 359,4 | 11,43 |
| 2 · Früher | 0,675 / 1,132 | 0,552 / 0,842 | 198,6 / 88,4 | 312,5 | 11,00 |
| 2 · Neu | 0,709 / 1,185 | 0,524 / 0,816 | 185,8 / 87,5 | 281,3 | 11,20 |
| 3 · Zwischenstand | 0,773 / 1,370 | 0,596 / 0,884 | 253,4 / 104,2 | 390,6 | 11,41 |
| 3 · Neu | 0,627 / 1,081 | 0,497 / 0,829 | 172,7 / 84,3 | 296,9 | 11,22 |

Jede Zahl ist der Median der zugehörigen Kennzahl aus 16 Prozessen. Die ersten zwei Zeitspalten enthalten Transport und SDK. Die Servermessung ab Reihe 2 verwendet die mittlere Bearbeitungszeit pro Aufruf zwischen zwei Zählerständen. Sie umfasst den Handler und den Aufbau des Ergebnisses. Die CPU-Stichprobe erfasst nur den Rust-Prozess. Messwerte jeweils innerhalb einer Reihe vergleichen.

Gegenüber dem Zwischenstand brauchte die neue Fassung in allen acht Welten weniger Serverzeit pro neuer Gruppe. Beim Median der gesamten MCP-Anfragen waren es ebenfalls alle acht. Gegenüber der früheren Fassung waren es 6 von acht im Server und 4 von acht beim Client.

### Was der Agent beim Start bekommt

Der volle Werkzeugkatalog ist jetzt teurer. Die [Startmessung](../test/native-discovery.mjs) verwendet 26.3, einen Spieler, keine zusätzlichen Rechte und keine Spielverbindung. Sie misst den Prozessstart bis einschließlich `tools/list` und `mc_status`. Nach einem Warmlauf pro Variante folgen je 20 frische Prozesse in ausgeglichener Reihenfolge. Die Kataloggröße umfasst nur `tools/list`. Der Speicherwert ist eine Stichprobe nach der Messung.

| Modus | Werkzeuge | Bytes | Tokens | Start in ms · p50 / p95 | RSS in MiB · p50 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frühere Version | 13 | 10.144 | 2.627 | 20,13 / 23,93 | 7,78 |
| Vollständiger Umfang | 13 | 21.354 | 5.481 | 21,76 / 23,37 | 7,93 |
| `--focus design` | 7 | 15.559 | 4.023 | 21,69 / 24,10 | 7,79 |
| `--focus play` | 12 | 8.634 | 2.218 | 21,39 / 26,56 | 7,71 |

Die [Anleitungen](guides/) lassen sich als MCP-Ressourcen einzeln laden. Ein unveränderter Aufruf ohne Profil behält den gesamten für das Ziel zugelassenen Funktionsumfang. Bei wiederholten Spieltests ist `--focus play` sinnvoll, beim Entwurf ohne Weltzugriff `--focus design`. Die Filter ersetzen die Berechtigungen des Betreibers nicht.

Was kostet die erste Aufgabe mit Katalog? Für vier Tore ergeben die gemessenen Mediane plus Einmalkosten rechnerisch 5.574 Tokens für den früheren Katalog und den ausgeschriebenen Entwurf. Mit neuem Vollkatalog, Vorlagenaufbau und einer Verwendung sind es 6.538. Mit dem Entwurfskatalog sind es 5.080. Bei zwei Verwendungen derselben Vorlage ergibt die gleiche Rechnung 6.790 für den Vollkatalog gegenüber 8.521 beim früheren Verfahren. Diese Beispielrechnung zählt den Katalog einmal. Wie oft eine konkrete Anwendung ihn in den Modellkontext übernimmt, kann davon abweichen.

Bei drei identischen Abfragen des Material- und Gegenstandskatalogs sank die JSON-Größe der SDK-Antworten von 5.418 auf 2.605 Bytes und die Schätzung von 1.724 auf 849 Tokens. Die inhaltlich ausgewertete Antwort umfasste jeweils 816 Tokens. Die ältere [MCP-Fassung vom November 2025](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#structured-content) empfiehlt die Textkopie zur Abwärtskompatibilität. In der [Fassung vom Juli 2026](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#structured-content) fehlt diese Empfehlung. Die Voreinstellung liefert weiter beide Darstellungen. Nur wenn die Anwendung das strukturierte Ergebnis tatsächlich auswertet, lässt sich die Textkopie mit `--structured-only` gezielt abschalten.

### Platzbedarf der Blockdaten

Die [Datenerzeugung](../tools/native-data.mjs) teilt Eigenschaftslisten, Formen, Orientierungen, Auflage- und Lichtdaten zwischen Blockarten mit identischen Werten. So können beispielsweise zwei Holzarten dieselben Treppenformen verwenden. Die [Rust-Registry](../native/registry.rs) bezieht diese Daten über gemeinsame Referenzen. Materialidentität, Farbe und Verhalten bleiben getrennt.

Die 13 Tabellen enthalten insgesamt 14.906 Blockeinträge mit 387.502 Zuständen und 3.061 unterschiedlichen Gruppen innerhalb der jeweiligen Tabellen. Die Zählung umfasst mehrere Versionen derselben Materialart. Nach Auflösen der Gruppen stimmten alle Daten mit der ungruppierten Fassung vor dieser Änderung überein. Die [Auswertung](../experiments/validation/summarize.mjs) kann beide Speicherformen aus den gleichen aktuellen Daten erzeugen.

| Messung | Ohne gemeinsame Gruppen | Mit gemeinsamen Gruppen |
| --- | ---: | ---: |
| Serialisierte Tabellen · Bytes | 12.495.014 | 6.121.965 |
| Deflate Stufe 9 · Bytes | 1.039.601 | 820.067 |

Die Zahlen messen das Datenformat. Der aktive Client hält nur die benötigten Protokolldaten vor. Die ausführbare Datei enthält auch die zusätzlichen Funktionen. Unter Windows x64 wuchs sie vom früheren Stand mit 4.840.448 auf 6.987.264 Bytes. Das ist ein anderer Vergleich als die isolierte Änderung am Datenformat.

### Bestehender JavaScript-Client

Im Vergleich fiel bereits vor der ersten Messung die Voraussetzung des [Lasttests](../test/load.mjs) aus. Der historische Stand `ff0ca5cb` verwendete andere Fassungen des MCP-SDKs, von Zod und UUID. Die Sperre gegen ungleiche Abhängigkeiten blieb erhalten. Der [aktuelle Test](../fixtures/baseline.mjs) verwendet den früheren Git-Stand dieser Untersuchung mit identischem Abhängigkeitsbaum. Die [alten Leistungsdaten](performance.md) beziehen sich weiterhin auf die damalige Kombination.

Bei [acht Konfigurationen](verification.md#api-compatibility) prüften jeweils zwei getrennte SDK-Sitzungen die Kompatibilität der bestehenden Eingaben und Ressourcen. Der Vergleich lässt bei vorhandenen Werkzeugen nur die genannten zusätzlichen optionalen Felder zu. Beide Profile bestanden auch den Kauf per CLI und per MCP. In beiden Fällen blieben ein Verkauf, eine Abbuchung und vier Gegenstände nach dem Neustart bestehen.

Auf Paper 26.3 folgten zwölf Lastintervalle in der Reihenfolge A–B–B–A mit je einem, vier und acht Spielern. Unter 1.656 gemessenen Anfragen lagen 1.440 Lesevorgänge und 72 Bewegungen mit anschließender Positionskontrolle. Es gab keine falsche Bestätigung und keine ungeprüfte Bewegung. Bei absichtlich erzeugter Überlast wurden pro Intervall neun Anfragen abgewiesen. Die zwölf Abbruchbestätigungen dauerten 2,23 bis 6,89 Millisekunden. Die Messung gilt für die lokale JS-Variante.

## Grenzen

- **Bild und Geschmack.** Die Kamera berechnet eine schematische Ansicht aus dem Blockraster. Die Zahlen beziehen sich auf das gewählte Blickfeld, die modellierten Formen und Materialfarben. Ressourcenpakete, Animationen, Shader, Text, Partikel, Himmel, vollständiges Tageslicht und das Urteil eines Spielers benötigen eigene Nachweise. Es gab keinen lizenzierten grafischen Client für diese Abnahme.
- **Welt und Rechte.** Modelle, gespeicherte Bauteile und Entwurfsdateien sind keine Spielwelt. Kontrollierte Ersetzung und Rücknahme erfordern die eigens freigeschaltete Servererweiterung auf einem isolierten, statischen Bauplatz. Physik, fremde Plugins, Änderungen zwischen zwei Aufnahmen und abgelaufene Belege erlauben keine Zusage einer weltweiten atomaren Transaktion. Für gewöhnliche Spieler bleiben die Interaktionen des Zielservers maßgeblich.
- **Übertragbarkeit.** Die Spielprüfung nutzt einen eigens gebauten Modus, feste Eingaben und lokal verbundene Clients. Reaktionsvermögen von Menschen, WAN-Latenz und Last öffentlicher Server wurden nicht gemessen. Unterstützte Versionen für Lesen, Gehen, Beobachten und freigegebenes Bauen stehen in der [Kompatibilitätsübersicht](native.md).
- **Vergleiche.** Einmalige Bau- und Spielzeiten sind Beobachtungen auf einem Rechner. Die Mikrotests nutzen wiederholte Paarläufe. Das 95. Perzentil ist bei 20 Werten der 19. sortierte Wert. Aussagen zu höheren Perzentilen, einer konkreten Modellrechnung oder einem garantierten Geschwindigkeitsgewinn sind daraus nicht möglich.
