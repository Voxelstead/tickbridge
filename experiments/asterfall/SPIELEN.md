# Asterfall · Vier Winde

**BedWars für 2 bis 8 Personen · Java Edition 26.3 · Paper 26.3 · Java 25**

Vier Häfen liegen um ein schwebendes Observatorium. Schützt euer Bett, schlagt eine Brücke zu einem Koi und entscheidet, wann ihr die Mitte halten wollt. Wer bei der Sonnenwende das Zentrum allein kontrolliert, hat zwölf Sekunden Rückenwind für einen Angriff.

[Server einrichten](#einen-testserver-einrichten) · [Erste Minute](#die-erste-minute) · [Einkaufen](#markt-und-ausbau) · [Regeln](#spielregeln) · [Fehlersuche](#wenn-etwas-hakt)

## Einen Testserver einrichten

> **Nur auf einer eigenen frischen Testinstanz spielen.** Asterfall steuert die Hauptwelt, Spielregeln, Uhrzeit, Wetter, PvP, Spielmodus, Teilnehmerinventare und die Anzeige. Eine laufende Survival-Welt, ein Netzwerk-Hub und Charaktere mit eigenen Gegenständen sind ungeeignet. Das Plugin speichert keine laufende Runde. Es braucht weder Tickbridge noch eine Mod auf den Spielclients.

1. Lege einen **neuen leeren Serverordner** an. Verwende Paper 26.3 und Java 25. Getestet wurde Build 277. Lege dein separat bezogenes Paper als `paper.jar` hinein. Halte den Server bis zum Abschluss der Konfiguration gestoppt. Beachte die [Minecraft-EULA](https://www.minecraft.net/de-de/eula). Das Paket enthält weder den Server noch eine Zustimmung.
2. Kopiere den Ordner `plugins` aus dem Spielpaket in den Serverordner. Es müssen `plugins/Asterfall.jar` und `plugins/Asterfall/config.yml` vorhanden sein. Die mitgelieferte Konfiguration aktiviert den eigenständigen Aufbau mit `dedicated: true` und `source: empty`.
3. Übernimm vor Erzeugung der Welt die folgenden Werte in `server.properties`. Vermeide doppelte Einträge. Das Beispiel nimmt nur lokale Verbindungen an. Für mehrere Rechner braucht ihr eine entsprechend erreichbare private Testinstanz mit Anmeldung und Freigabe der vorgesehenen Konten.

```properties
server-ip=127.0.0.1
server-port=25565
online-mode=true
white-list=true
enforce-whitelist=true
enable-rcon=false
max-players=8
level-name=asterfall
level-type=minecraft:flat
generator-settings={"biome":"minecraft:plains","layers":[{"block":"minecraft:bedrock","height":1},{"block":"minecraft:dirt","height":2},{"block":"minecraft:grass_block","height":1}]}
generate-structures=false
spawn-protection=0
gamemode=spectator
pvp=true
view-distance=12
```

4. Starte im Serverordner mit `java -Xms512M -Xmx2G -jar paper.jar --nogui`. Erledige den vom Server geforderten EULA-Schritt eigenständig, falls du zustimmst. Warte nach dem Start auf **`AF_READY cells=82088`**. Die gewöhnliche Startmeldung von Paper kann früher erscheinen. Die Karte ist im Plugin enthalten. Ein zusätzlicher Import würde die Überprüfung stören.
5. Ergänze mit `whitelist add Spielername` in der Serverkonsole die zugelassenen Konten. Verbinde die Spielclients mit `127.0.0.1:25565` auf demselben Rechner oder der Adresse eurer Testinstanz. Zum Spielen sind keine OP-Rechte nötig. Beende die Instanz nach einer Runde mit `stop` in der Serverkonsole.

Die zusätzliche Datei `Asterfall-26.3.schem` ist eine unabhängige Kopie des auf Paper gebauten und zurückgelesenen Blockmodells im Sponge-v3-Format. Sie enthält weder Spiellogik noch schwebende Beschriftungen. Ihr Bezugspunkt liegt auf Laufhöhe in der Mitte. Für dieselben absoluten Koordinaten gehört er nach **X 0, Y 96, Z 0**. Der umschließende Quader reicht von `-90 67 -90` bis `90 145 90`. Importiere die Datei nur in ein leeres Übungsgelände. Berücksichtige beim Import die Luft im Quader.

## Die erste Minute

1. **Beitreten.** Gib mit leerem Inventar `/af join` ein. Freie Plätze werden zuerst auf die kleinsten Teams verteilt. Mit `/af team red` wählst du den Nordhafen. Für Ost, Süd und West heißen die Argumente `blue`, `yellow` und `lime`. Jedes Team hat zwei Plätze.
2. **Starten.** Mindestens zwei Häfen müssen besetzt sein. Wenn alle `/af ready` eingeben, startet ein Countdown von fünf Sekunden. Ein zweites `/af ready` nimmt die Bereitschaft zurück. Bei einem Teamwechsel musst du sie neu bestätigen.
3. **Ausrüsten.** Geh vom Start drei Blöcke zurück in die Schmiede. Warte auf acht Eisen, öffne unter der türkisen Markise den Markt und kaufe zweimal 16 Wolle. Ein Linksklick kauft ein Angebot und schließt das Fenster. Für den zweiten Kauf öffnest du es erneut.
4. **Route wählen.** Der direkte Steg führt zur Mitte. Für einen geraden Übergang ohne Sprünge reichen 24 Wollblöcke ab der Kante. Über einen Seitensteg kostet der kürzeste rechtwinklige Weg zum nächsten Koi 26. Das sind Modellwerte. Die eigene Streckenführung bestimmt den Verbrauch.
5. **Angriff oder Ausbau.** Diamanten vom Koi finanzieren den Schutz des ganzen Teams. Der Ausbau befindet sich am orangefarbenen Stand. Smaragde im Observatorium bezahlen unter anderem Obsidian, Diamantausrüstung und Enderperlen.

| Befehl | Wirkung |
| --- | --- |
| `/af`, `/af status` | Hilfe, Phase, Hafen, Bett, persönliche Werte und Zahl aktuell gesetzter Blöcke |
| `/af join`, `/af leave` | Beitreten oder Platz aufgeben. Verlassen während des Spiels ist endgültig für die Runde. |
| `/af team red`, `/af ready` | Hafen wechseln oder Bereitschaft umschalten |
| `/af shop`, `/af upgrades` | Markt oder Ausbau in Reichweite eines passenden Stands öffnen |
| `/af depot` | Gemeinsames Depot am Goldblock der eigenen Schmiede öffnen |

## Markt und Ausbau

Ein Rechtsklick auf Werkbank, Schmiedetisch oder Depotblock öffnet das zugehörige Menü. Ziele beim goldenen Depot auf die senkrechte Vorderseite. Wer direkt davor steht und zu hoch zielt, trifft die dunkle Ziertreppe darüber. Der Markt akzeptiert Käufe im Umkreis von 4,6 Blöcken. Im Depot lagert die obere Reihe bis zu 64 Einheiten der gewählten Währung ein, die untere hebt sie ab. Das Team teilt den Bestand. Zum Weitergeben von Rohstoffen dient das Depot. Direktes Wegwerfen ist gesperrt.

| Warengruppe | Preis pro Kauf |
| --- | --- |
| Bauen | 16 Wolle für 4 Eisen · 12 Endstein für 24 Eisen · 16 Holz für 4 Gold |
| Verteidigung | 6 Glas für 12 Eisen · 4 Obsidian für 4 Smaragde |
| Schwerter | Stein für 10 Eisen · Eisen für 7 Gold · Diamant für 4 Smaragde |
| Fernkampf | Bogen für 10 Gold · 8 Pfeile für 2 Gold |
| Taktik | TNT für 4 Gold · Goldapfel für 3 Gold · Enderperle für 4 Smaragde · 2 Windladungen für 24 Eisen |
| Dauerhafte Werkzeuge | Schere für 20 Eisen · Eisenaxt für 16 Eisen · Steinspitzhacke für 10 Eisen, danach Diamantspitzhacke für 6 Gold |
| Dauerhafte Rüstung | Hose und Stiefel aus Eisen für 12 Gold oder Diamant für 6 Smaragde |
| Teamausbauten | Schärfe für 4 Diamanten · Schutz für 2, 4 und 8 Diamanten · Schmiede für 2 und 4 Diamanten · einmaliger Alarm für 1 Diamanten |

Dauerhaft bedeutet bis zum Rundenende. Bei einer Rückkehr erhältst du wieder ein Holzschwert, deine Rüstungsstufe und deine gekauften Werkzeuge. Andere Käufe gehen beim Tod verloren. Getragene Rohstoffe können beim Gegner landen. Wer das eigene Depot nutzt, kann einen Vorrat sichern.

## Spielregeln

- Das Bett einer aktiven Mannschaft erlaubt die Rückkehr nach vier Sekunden. Der Startschutz dauert drei Sekunden und kann durch Kampf oder Bauen früher enden. Eine bereits zugesagte Rückkehr bleibt bei anschließendem Bettverlust erhalten.
- Schütze die beiden Betthälften. Ein Gegner kann das Bett durch den Abbau einer Hälfte zerstören. Eigene Betten und das ursprüngliche Bauwerk sind geschützt. Spielerblöcke lassen sich abbauen. Glas, Endstein und Obsidian überstehen den Blockschaden durch TNT. Die Zündzeit beträgt 55 Serverticks.
- Bauen ist zwischen Y 89 und Y 111 und bei X und Z von −94 bis +94 erlaubt. Schmieden, Startbereiche sowie die Mitte der öffentlichen Generatoren bleiben frei. Wer unter Y 81 fällt oder die Arena verlässt, verliert ein Leben.
- Diamanten und Smaragde erscheinen ab Minute vier und acht schneller. Zur vollen Spielminute vor dem Zeitlimit zählt der Bereich von 5,25 Blöcken um den Smaragdgenerator. Ist genau ein Team anwesend, erhält eines seiner anwesenden Mitglieder nach Möglichkeit zwei Smaragde und alle aktiven Mitglieder bekommen zwölf Sekunden Tempo.
- Bei einer Trennung mit intaktem Bett gibt es 20 Sekunden für die Rückkehr. Ohne Bett kann die Trennung das Ausscheiden bedeuten. Nach zwölf Minuten erlöschen die übrigen Betten. Wer dann fällt, scheidet aus.
- Das letzte Team gewinnt. Nach 16 Minuten zählen nacheinander verbliebene Spieler, zerstörte Betten und finale Abschüsse. Bei Gleichstand endet die Runde unentschieden. Die Zeiten beruhen auf 20 Serverticks pro Sekunde.
- Nach sieben Sekunden setzt das Plugin die Runde zurück. Die anwesenden Teilnehmer können erneut `/af ready` eingeben. Zuschauer können mit `/af join` in der nächsten Lobby einsteigen.

## Wenn etwas hakt

| Symptom | Nächster Schritt |
| --- | --- |
| `Asterfall offline` | Server stoppen. Weltname, Java- und Paper-Version und den genauen Pfad der Konfiguration prüfen. |
| `AF_BOOT` oder kein `AF_READY` | Den ersten gemeldeten Block prüfen. Start auf einer belegten oder nach einem Absturz unvollständigen Karte wird abgelehnt. Alten Stand aufheben und bei Bedarf eine frische, getrennte Testinstanz anlegen. |
| Alle stehen im Zuschauermodus | `/af join` mit leerem Inventar eingeben. Mit `/af status` die Phase prüfen. |
| Countdown beginnt nicht | Zwei unterschiedliche Häfen besetzen. Nach Teamwechseln erneut Bereitschaft melden. |
| Teile des Bauwerks fehlen in der Ferne | Sichtweite von Client und Server sowie geladene Chunks prüfen. Die äußersten Kanten liegen 180 Blöcke auseinander. |

**Prüfstand 1.0.2.** Der eigenständige Start wurde ohne Hilfsplugins auf einem isolierten lokalen Paper mit zwei automatischen Verbindungen getestet. Alle 82.088 Sollblöcke bestanden die Stützprüfung in der Testwelt. Die Achterpartie lief im separaten Tickbridge-Labor mit einem experimentellen nativen Client. Eine Partie mit menschlichen Spielern, grafischer Client und öffentlicher Serverbetrieb sind nicht abgenommen.
