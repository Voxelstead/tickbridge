# Asterfall · Versuchsplan

## Fragestellung

Kann ein Agent eine eigenständige BedWars-Arena von der ersten Silhouette bis zur wiederholbar spielbaren Runde mit dem regulären Tickbridge-MCP bearbeiten, ansehen und prüfen? Welche Informationen muss er außerhalb des MCP rekonstruieren? Die Baseline ist der unveränderte Rust-Release aus Tickbridge `69c7244` mit Node-SDK über stdio, Paper 26.3 Build 277 und Java 25.

## Vorgehen

1. Einen Spawn-Bogen im nativen Modellwerkzeug entwickeln. Einen Lichtblock ändern, das Ergebnis vergleichen und den Entwurf als Sponge v3 auslesen. Grenzen für Größe, Komposition, Farbwahl, Linien und Referenzen separat testen.
2. Vier gleichwertige Häfen, vier Außeninseln und die Mitte mit organischen Klippen, Holzbau, Metall und Vegetation entwerfen. Die Geometrie vor der Platzierung aus Spielerhöhe, von oben und in Schnitten prüfen. Explizit festhalten, wofür lokaler Code nötig ist.
3. Das Bauwerk im isolierten Labor über die regulären Werkzeuge setzen. Keine Weltdateien manipulieren. Plan, bereits belegte Zellen, unbekannte Blöcke, Rückmeldung des Servers und beobachtete Differenzen getrennt prüfen. Unterbrechung, Nachbesserung und Rücknahme testen.
4. Eine Spielrunde mit realen Verbindungen durchführen. Inventar und Preise, PvP, Respawn, Betten, Ende und Aufräumen belegen. Hilfspositionen und Zeitverkürzungen von tatsächlichen Spielhandlungen trennen. Gleiche Anläufe und Höhen für alle vier Teams prüfen.
5. Schrittfolgen bei gleichem Endzustand vergleichen. Hauptgrößen sind erfolgreiche, nachgewiesene Ergebnisse, Aufrufe und Kontext pro Ergebnis. Latenz und Serverzeit separat berichten. Schutz vor unbekannten oder fremden Zellen, unbestätigten Effekten und wiederholten Käufen bleibt unverändert.

## Messregeln

- Ein Aufruf ist ein `tools/call`, unabhängig von internen Schritten. Initialisierung und `tools/list` separat. Bewusste Negativtests gesondert kennzeichnen. Von Messungen keine Behauptungen über alle Modelle, Clients oder Hardware ableiten.
- Kompakte UTF-8-Darstellung von Argumenten, vollständiger SDK-Antwort und `structuredContent`. Keine JSON-RPC-Hülle. Optional `gpt-tokenizer` mit `o200k_base` auf Argumenten und einer strukturierten Ergebniskopie. Bildbytes, redundanter Text, Dateiarbeit und lokale Kompilierung getrennt. Das sind reproduzierbare Vergleichswerte, keine abgerechneten Chat-Tokens.
- Laufzeit vom SDK-Aufruf bis zum dekodierten Ergebnis. Kaltstart separat. Vergleichsläufe nach Aufwärmen in wechselnder Reihenfolge. p50 und p95 per Nearest Rank mit Stichprobengröße. Bei wenigen Werten Rohdaten zeigen. Weder ein Renderbild noch ein gesendetes Paket beweist den Weltzustand.
- Anfragen mit Zustandseffekt erhalten eine eigene ID. Gleiches Kommando nach unklarer Antwort erst nach Abgleich wiederholen. Keine Veröffentlichung von Welten, Rohlogs, persönlichen Pfaden, privaten Manifesten oder Schlüsseln.
