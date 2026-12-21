# Bullshit-Bingo – Designentwürfe

Drei klickbare Prototypen für dieselbe App, jeweils eine einzige, eigenständige HTML-Datei: CSS und JS stehen inline, es gibt keine CDNs, keine Webfonts und keine externen Bilder. Alle Daten sind Mock-Daten, ein Backend gibt es nicht. Zum Ansehen `index.html` im Browser öffnen.

| Datei | Richtung |
|---|---|
| `entwurf-1-corporate-camouflage.html` | Tarnung als ödes Intranet-Tool |
| `entwurf-2-bingohalle.html` | Laute Retro-Bingohalle mit Neon |
| `entwurf-3-clean-modern.html` | Ruhiges, modernes Produkt-Design (Hell/Dunkel) |
| `index.html` | Übersicht mit Links und Sprungmarken |
| `screenshots/` | Playwright-Screenshots, Mobil 390×844 und Desktop 1280×800, jeweils @2x |

## Was alle drei Entwürfe gemeinsam haben

- **Start/Beitreten:** Für den Beitritt braucht es nur einen Raumcode (4 Buchstaben) und einen Spitznamen. Es gibt kein Login und kein Passwort. Der Button „🎲 Zufallsname“ erzeugt grammatisch passende, meist alliterierende Namen wie „Agiles Alpaka“, „Kreative Krake“ oder „Proaktiver Pinguin“.
- **Raum erstellen → „Begriffe anpassen“:** Der Host kann Standardbegriffe abwählen und eigene hinzufügen. Unter 24 aktiven Begriffen lässt sich kein Raum erstellen. Danach erscheinen Raumcode und Einladungslink mit Kopier-Button.
- **Spielkarte:** 5×5-Raster, das bei jedem Laden und bei „Neue Karte“ aus dem Begriffspool des Raums neu gemischt wird. Das Mittelfeld ist frei. Ein Tippen markiert ein Feld, ein zweites Tippen nimmt die Markierung zurück. Die Linienerkennung (Zeilen, Spalten, Diagonalen) ist echt, eine fertige Linie wird hervorgehoben.
- **Lange Begriffe:** Die Texte enthalten weiche Trennstellen (`&shy;`) und nutzen `hyphens: auto`. Die Grundschriftgröße hängt von der Textlänge ab, und ein JS-Fitting verkleinert die Schrift, bis der Text ins Feld passt. In den Screenshots gibt es bei 390 px Breite kein abgeschnittenes Feld. Die kleinste Schrift liegt bei 11 px mobil und 12,5 px am Desktop.
- **Mitspieler:** 6 simulierte Mitspieler mit unterschiedlichem Fortschritt, jeweils mit „noch N bis Bingo“, einer Mini-Heatmap der Karte und den Plätzen 1./2./3. Die Simulation läuft weiter, die Mitspieler markieren also live.
- **Live-Feed (Ehrensystem):** Jede Markierung und jede Rücknahme ist für alle sichtbar („Kevin hat „Synergie“ markiert“, „Anna hat BINGO! 🎉“). Der Feed steht in allen Entwürfen prominent im Blick.
- **BINGO:** Es gibt eine Feier, und man bekommt einen Platz. Die Runde läuft für alle anderen weiter, ein Game Over gibt es nicht. Zur Auswahl stehen „Neue Karte“ (nur für mich), „Neue Runde für alle“ und „Weiterspielen“.
- **Sprungmarken zum Testen:** `#spiel` und `#bingo` funktionieren in allen Entwürfen, dazu kommen `#chef` (1), `#beamer` (2) und `#dunkel` (3). Für die Begriffsauswahl gelten `#katalog` (1) bzw. `#begriffe` (2, 3). Die Marken werden nur beim Laden der Seite ausgewertet.
- Alle Ziele sind mobil mindestens 44 px groß, der Tastaturfokus ist sichtbar, Felder lassen sich mit Enter/Leertaste umschalten, und `prefers-reduced-motion` wird respektiert.

---

## Entwurf 1 – Corporate Camouflage

**Idee:** Die App tarnt sich als Behörden- bzw. Konzern-Intranet: das „B.I.N.G.O.-Portal“, also „Besprechungs-Indikatoren-Nachweis gemäß Organisationsrichtlinie“. Die Bingokarte heißt dort „Erfassungsmatrix“ mit Spalten A–E und Zeilen 1–5, Bingo heißt „Vorgang abgeschlossen“, die Mitspieler sind „Bearbeiter*innen“ und der Feed ist ein „Änderungsprotokoll“ mit Zeitstempeln. Die Satire steckt im todernsten Ton, etwa „Konfetti gemäß Corporate-Design-Richtlinie 4.2“ oder der Status „Kritisch“, wenn jemandem nur noch ein Feld fehlt.

**Zielstimmung:** Trocken und unauffällig. Wer zufällig auf den Bildschirm schaut, sieht ein langweiliges Tool und nichts Verdächtiges.

**Screens:**
- Start mit Anzeigename, „Bestehendem Vorgang beitreten“ und „Neuen Vorgang anlegen“
- Schritt-Assistent „Begriffskatalog anpassen“ (Tabelle mit Checkboxen, Filter, eigene Einträge, Herkunft „Standard/Eigener Eintrag“)
- Freigabe mit Vorgangsnummer und Link
- Erfassungsbogen mit KPI-Leiste (Erfasst, Offen bis Abschluss, Platzierung, Laufzeit), Matrix, Änderungsprotokoll und Bearbeiter*innen-Tabelle mit Mini-Matrix
- BINGO als „Systemmeldung“ mit Ticketnummer und dezentem Konfetti, das nur im Dialog fällt
- **Chef-Modus:** Esc oder „Berichtsansicht“ blendet eine Budget-Tabelle ein, und auch der Tab-Titel ändert sich. Mit dem Tab „Erfassung“ oder erneutem Esc geht es zurück.

**Stärken**
- Der Entwurf passt am besten zum Einsatz im echten Meeting und wirkt auch bei geteiltem Bildschirm unauffällig.
- Der Humor ist eigenständig und unterscheidet das Produkt klar von generischen Bingo-Apps.
- Die Informationsdichte ist hoch: Am Desktop sind Matrix, Protokoll und alle Mitspieler ohne Scrollen sichtbar.
- Die Zeitstempel im Protokoll passen gut zum Ehrensystem, weil Mogeln nachvollziehbar bleibt.

**Schwächen**
- Der Jubelmoment fällt bewusst klein aus, das Spiel macht dadurch emotional weniger her.
- Die Begriffe selbst stehen lesbar in der Matrix. Wer genau hinsieht, merkt also doch etwas; der Chef-Modus mildert das nur ab.
- Mobil muss man die Werkzeugleiste horizontal scrollen. Kleine Schriften und der dichte Look wirken auf dem Handy etwas gedrängt.
- Die Sidebar-Navigation ist reine Kulisse und sollte im echten Produkt entfallen oder funktionieren.

## Entwurf 2 – Bingohalle / Retro

**Idee:** Eine Spielhalle auf dem Handy: Neon-Schild mit blinkender Lauflicht-Umrandung, B-I-N-G-O-Kugeln über der Karte, dicke pinke „Dauber“-Stempel mit Spritzern beim Markieren, eine LED-Anzeigetafel mit „NOCH 1!“-Blinken und ein LIVE-Ticker. Bei BINGO fallen die fünf Kugeln von oben ins Bild, ein Strahlenkranz dreht sich, es gibt viel Konfetti, und die Karte wackelt.

**Zielstimmung:** Laut, verspielt, Kirmes. Gemeinsam lachen statt heimlich spielen.

**Screens:**
- Start mit Neon-Schild, Spielername, Raumcode im LED-Stil und „Neuen Raum eröffnen“
- „Begriffe anpassen“ als An/Aus-Chips (Standard pink, eigene cyan, abgewählte durchgestrichen) mit Zähler
- „Dein Raum ist offen!“ mit riesigem LED-Code und Link
- Spiel mit Karte, eigenem Status („Noch 2 bis Bingo“), Anzeigetafel, Live-Ticker und mobil einer horizontalen Spielerleiste über der Karte
- BINGO-Overlay mit Platz, Mini-Podium und Aktionen
- **Hallen-Anzeige** für Beamer/TV: Podium 1–3, große Heatmaps aller Karten (pulsierend, wenn jemandem nur noch ein Feld fehlt) und ein durchlaufendes Laufband
- **Pssst-Modus:** keine Blink- oder Wackel-Effekte, und BINGO erscheint nur als kleines Banner

**Stärken**
- Der Entwurf macht am meisten Spaß und liefert den befriedigendsten Moment beim Markieren und beim BINGO.
- Die Spielelemente (Stempel, Kugeln, Anzeigetafel) sind sofort verständlich und brauchen keine Erklärung.
- Die Hallen-Anzeige eignet sich gut für Präsenz-Meetings oder Team-Events.
- Der Entwurf hat eine starke Persönlichkeit und Screenshots, die man gerne teilt.

**Schwächen**
- Im echten Video-Call fällt er auf, besonders bei Bildschirmfreigabe oder wenn das Handy-Licht leuchtet. Ohne Pssst-Modus ist er nicht meeting-tauglich.
- Viele Glow-Schatten und Animationen können auf schwachen Geräten Akku kosten. Leistung und Lesbarkeit müssen auf echten Geräten geprüft werden.
- Weiße Schrift auf dem pinken Stempel erreicht nur knapp AA (rund 4,6:1). Für fette Schrift reicht das, schöner wäre mehr Abstand.
- Die Display-Schrift („Arial Black“/„Impact“) ist nicht überall installiert, der Fallback ist eine fette Systemschrift. Auf den Karten selbst steht bewusst die normale fette Systemschrift, weil Display-Schriften zu breit sind.

## Entwurf 3 – Clean & Modern

**Idee:** Ein gut gemachtes, modernes Mobile-Produkt mit ruhigem Raster, weichen Karten, einem einzigen Akzent (Grün) und Gold für die Gewinnlinie. Der Witz liegt in der Textzeile („Meetings. Jetzt mit Gewinnchance.“), nicht im Look. Die Funktion „**Steht auch auf deiner Karte – Markieren**“ ist neu: Markiert jemand einen Begriff, der auch auf meiner Karte steht, erscheint ein Toast mit einem Ein-Klick-Button. Das passt gut zum Ehrensystem.

**Zielstimmung:** Aufgeräumt, hochwertig, leise. Man kann die App im Meeting offen haben, ohne dass es peinlich wird.

**Screens:**
- Start (Desktop: links Pitch mit Karten-Vorschau, rechts das Formular; mobil nur das Formular)
- „Begriffe anpassen“ mit Chips, Zähler, Alle/Keine und eigenen Begriffen samt Badge „eigen“
- „Dein Raum ist bereit“ mit Code und Link
- Spiel mit App-Bar (Raum-Chip zum Kopieren, Avatar-Stapel, Diskret, Hell/Dunkel, Verlassen), Fortschrittsanzeige „Noch N bis Bingo“, Karte, Live-Feed und Mitspielerliste mit Fortschrittsbalken, Mini-Heatmap und Medaillen
- BINGO als Bottom-Sheet (mobil) bzw. Dialog (Desktop) mit Podium; Platz 3 wird als „noch frei – die Runde läuft weiter“ angezeigt
- **Dark Mode:** folgt der Systemeinstellung und lässt sich umschalten
- **Diskret-Modus:** entsättigte Farben, keine Animationen, kein Konfetti, keine Toasts, BINGO nur als stiller Hinweis, Tab-Titel „Notizen“

**Stärken**
- Die Lesbarkeit ist am besten: größte Schriften in den Feldern und guter Kontrast in Hell und Dunkel.
- Der Entwurf lässt sich am leichtesten bauen, warten und erweitern, weil alle Farben als CSS-Variablen definiert sind und weitere Themes damit einfach sind.
- Der Hinweis „Auch auf deiner Karte“ ist eine echte UX-Idee für Multiplayer und das Ehrensystem.
- Er ist mobile-first, und Mobil- und Desktop-Layout sind sauber getrennt.

**Schwächen**
- Er hat den wenigsten Eigencharakter und kann generisch wirken, weil der Humor nur in den Texten steckt.
- Der BINGO-Moment ist zurückhaltend; manche werden sich mehr Krawall wünschen.
- Am Desktop bleibt rechts und links etwas ungenutzter Raum.
- Mobil liegt die Mitspielerliste unterhalb von Karte und Feed. Den schnellen Überblick gibt es nur über den Avatar-Stapel oben und die Toasts.

---

## Empfehlung

> **Entschieden am 21.12.2026: Entwurf 2 „Bingohalle“ ist die Basis.** Details und die beim Bauen zu behebenden Schwächen stehen in `docs/PLAN.md`, Entscheidung E. Die folgende Empfehlung des Design-Agenten bleibt zur Nachvollziehbarkeit stehen.

**Entwurf 3 (Clean & Modern) als Basis nehmen und gezielt Elemente aus 1 und 2 übernehmen:**

1. **Aus 3:** Layout, Komponenten, Hell/Dunkel, Diskret-Modus und den Hinweis „Steht auch auf deiner Karte“. Diese Basis ist am besten lesbar, am robustesten auf kleinen Displays und am wartbarsten.
2. **Aus 2:** die **Hallen-Anzeige** als eigene Beamer-/TV-Route (z. B. `/r/CODE/tv`) und eine optionale lautere BINGO-Feier (Kugeln, Stempel-Animation) als „Party“-Einstellung pro Raum. Standard bleibt die leise Variante.
3. **Aus 1:** den **„Chef kommt“-Tarnbildschirm** (Esc → Tabelle, Tab-Titel ändert sich) als Teil des Diskret-Modus. Den trockenen Behörden-Humor in den Texten kann man als Easter Egg einsetzen, z. B. „Ticketnummer“ im BINGO-Dialog.

Weil in Entwurf 3 alle Farben über CSS-Variablen laufen, lassen sich „Bingohalle“ und „Tarnung“ später auch als Skins nachrüsten, ohne das Layout anzufassen.

## Hinweise für die Umsetzung

- **Silbentrennung:** Auf die Silbentrennung per `hyphens: auto` allein ist kein Verlass, weil Chromium unter Linux und Windows nicht überall deutsche Wörterbücher mitbringt. Die Standardbegriffe enthalten deshalb weiche Trennstellen. Eigene Begriffe des Hosts haben keine; dort greifen das JS-Fitting und als letzte Rettung `overflow-wrap`. Besser wäre es, beim Speichern automatisch `&shy;` einzufügen, z. B. mit deutschen Trennmustern.
- **Kleine Korrekturen:** Aus „Ich hab da eine Hard Stop“ wurde „einen Hard Stop“. Der Pool enthält 62 Begriffe: die vorgegebenen plus eigene im selben Stil, etwa „Können wir das parken?“, „Dein Bild ist eingefroren“ oder „Agenda? Welche Agenda?“.
- **Raumcode:** Das Format (4 Buchstaben ohne I/O) ist nur ein Platzhalter und sollte mit dem Architekturplan abgestimmt werden.
- **Nur im Prototyp:** Die Sprungmarken greifen nur beim Laden. „Kopieren“ nutzt die Clipboard-API (bei `file://` evtl. ohne Wirkung). Die Mitspieler-Simulation ist zufällig, daher unterscheiden sich die Screenshots je Durchlauf.

## Screenshots (`screenshots/`)

Benennung: `entwurf-<n>-<mobile|desktop>-<schritt>.png`

1. `1-start`: Start/Beitreten
2. `2-begriffe`: Begriffe anpassen (ein eigener Begriff ergänzt, einer abgewählt)
3. `3-raum-erstellt`: Raumcode und Link
4. `4-spiel`: Spielkarte; mobil zusätzlich `4-spiel-ganze-seite`
5. `5-bingo`: BINGO-Moment
6. Bonus je Entwurf: `6-chef-modus` (1), `6-beamer` (2), `6-dark` (3)

Zusätzlich für Entwurf 3: `7-hinweis-toast` („Steht auch auf deiner Karte“) und `8-diskret` (Diskret-Modus nach BINGO).
