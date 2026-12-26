# Tickbridge nach der Asterfall-Studie

**Kurzfassung vom 26. Dezember 2026.** Tickbridge kann einen Entwurf aus Spielerhöhe untersuchen, wiederverwendbare Bauteile ändern und das Ergebnis mit einer zweiten Beobachtung prüfen. Im Test ließ sich ein Wappen mit 225 Blöcken in zwei statt 43 Aufrufen auf eine gewölbte Fläche übertragen. Bei einer vollständigen Achterpartie sank der Aufwand von 318 auf 139 Aufrufe.

[Deutscher Befundbericht](field-study.md) · [Bauanleitung und Beispiele](building.md) · [Prüfprotokoll](native-verification.md) · [Versuche wiederholen](../experiments/validation/README.md)

![Vorderansicht und Profil des gewölbten Wappens](assets/studio/compass-day-hd.png)

## Was die Ergebnisse bedeuten

| Aufgabe | Ergebnis |
| --- | --- |
| Wegsuche | Der schnellere Zugriff auf Blockspalten ist integriert. Die zusätzliche Suche im aufrufenden Thread bleibt [ein Vergleichsversuch](field-study.md#kurze-wege-und-gleichzeitige-anfragen). Sie sparte CPU-Zeit, verzögerte aber bei vier parallelen Wegen in allen acht Welten die Statusantwort. |
| Abnahme | Der Windows-Build `82f82cec833e` bestand in einem ununterbrochenen Lauf 74 von 74 Schritten. Die [Testmatrix](evidence/studio-matrix.json) enthält 42 native und 50 JavaScript-Fälle. Für 21 Java-Versionen wurden 484 Spielprüfungen und 8.257.536 unabhängige Vergleiche mit gespeicherten Blockzuständen ausgewertet. |
| Praxistests | 22 Feldläufe mit acht vollständigen Partien und drei zusätzliche [historische Gegenproben](field-study.md#weitere-tests-aus-der-studie) bestanden. Ein Baukonto konnte die Revision von 3.051 Zellen nach einer Unterbrechung abschließen, zurücknehmen und wiederholen. Ein zweiter Spieler prüfte das Ergebnis. |
| Auswertung | Die [Messdatei](evidence/field-trials.json) enthält 123 Berichte einschließlich der Vergleichsfassungen und der getrennten Ressourcenmessungen. Die Prüfung verwendet nur die gespeicherten Daten und Bilder. Die [ursprüngliche Studie](../experiments/asterfall/BEFUNDE.md) bleibt als historische Kontrolle erhalten. |

## Lokal ausprobieren

Im Projektstamm mit Node 24 die Messungen nachrechnen. Dafür braucht man weder einen Spielserver noch installierte npm-Pakete.

```sh
node experiments/validation/check.mjs
```

Der [Hafen mit vier Luftschiffen](building.md#try-a-complete-scene) lässt sich mit dem Rust-Release-Build und den installierten Projektabhängigkeiten offline als PNG berechnen. Einen freien Dateinamen wählen.

```sh
node examples/preview.mjs silkport port.png
```

Die Vorschauen sind schematisch. Es gab keinen lizenzierten grafischen Minecraft-Client für diese Abnahme. Eine Revision bestehender Weltblöcke erfordert einen ausdrücklich freigegebenen statischen Studio-Bauplatz. Die Tempowerte gelten für den beschriebenen Testrechner. Tokens sind Vergleichsschätzungen. [Grenzen und offene Beobachtungen](field-study.md#grenzen) und [Wiederholungen nach Fehlern](native-verification.md) gehören zur Auswertung.
