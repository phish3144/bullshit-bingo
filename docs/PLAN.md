# Bullshit-Bingo – Konzept & Architekturplan

> Stand: 21.12.2026 · Status: Plan, noch kein Code · Zielplattform: Cloudflare Workers + Durable Objects
> Die visuellen Entwürfe liegen parallel unter `designs/`; dieser Plan ist bewusst design-neutral.

---

## 0. Kurzfassung

| Thema | Entscheidung / Empfehlung |
|---|---|
| Hosting | **Ein** Cloudflare Worker mit **Workers Static Assets** (kein Pages) |
| Echtzeit & Zustand | **Ein Durable Object pro Raum** (`RoomDO`), SQLite-Backend, **WebSocket-Hibernation-API** |
| Datenbanken | **Keine** – D1 und KV entfallen komplett (Begründung §9.4) |
| Raum-Code | 8 Zeichen, verwechslungsfreies Alphabet, angezeigt als `K7MQ-4XZP` (~39,6 Bit) |
| Identität | Kein Login. Spieler-Token (256 Bit) in `localStorage`, serverseitig nur als Hash |
| Karten | Serverseitig erzeugt (Seeded PRNG), Bingo-Prüfung serverseitig, Platzierung = Verarbeitungsreihenfolge im DO |
| Frontend | Preact + Signals + Vite, `@cloudflare/vite-plugin` für lokale Entwicklung |
| Tests | Vitest (Unit) + `@cloudflare/vitest-plugin` (DO-Integration) + Playwright (3 Browser parallel) |
| Kosten | Workers **Free** Plan reicht für 10–30 Personen mit großem Puffer (§13) |
| Entscheidungen A–E | A: Standardliste + pro Raum · B: Weiterspielen + Platzierung · C: Ehrensystem + Live-Feed · D: Offen per Link/Code · E: Design „Bingohalle“ (Entwurf 2) |

---

## 1. Produkt & Begriffe

Kolleginnen und Kollegen öffnen während eines (Video-)Meetings die App. Jede Person bekommt eine eigene, zufällig gemischte Bingo-Karte (Standard 5×5 mit Freifeld in der Mitte) mit wiederkehrenden Meeting-Floskeln. Fällt eine Floskel, markiert man das Feld. Reihe, Spalte oder Diagonale voll → **BINGO**. Alle im selben Raum sehen den Fortschritt der anderen, einen Live-Feed und die Platzierungen.

| Begriff | Bedeutung |
|---|---|
| **Raum** | Eine Spielsitzung, typischerweise ein Meeting. Hat Code, Link, Begriffspool, Spieler, Runden. Lebt max. 24 h nach letzter Aktivität. |
| **Runde** | Ein Bingo-Durchgang. Jede Runde → neue Karten für alle. Mehrere Runden pro Raum möglich. |
| **Karte** | N×N Felder pro Spieler und Runde, Begriffe ohne Wiederholung. |
| **Host** | Ersteller des Raums. Startet Runden, pflegt Begriffe. Rolle ist übertragbar. |
| **Feed** | Für alle sichtbarer Ereignisstrom („Kevin hat „Synergie“ markiert“). |
| **Spieler-Token** | Geheimnis im Browser, das Spieler über Reloads hinweg wiedererkennt. |

---

## 2. Entscheidungen A–E (vom Nutzer entschieden)

> **Nachtrag 22.12.2026:** A, B und D sind teilweise überholt. Der Admin pflegt die Standardliste zentral (statt nur im Code), es gibt eine dauerhafte Rangliste pro Name, und alle offenen Räume stehen öffentlich auf der Startseite. Details in §17.

### Entscheidung A: Begriffspool – ✅ **Standardliste + pro Raum**

- Die App liefert eine feste deutsche Standardliste aus (Anhang A, 100 Begriffe, im Code gebündelt).
- Beim Erstellen eines Raums kann der Host Standardbegriffe **abwählen** und **eigene Begriffe hinzufügen**. Auch später änderbar, wirksam ab der nächsten Runde.
- Keine dauerhaften Team-Listen, kein Login. Die Begriffe eines Raums verschwinden mit dem Raum.

Verworfen:
- *Nur feste Standardliste* – zu unflexibel, jedes Team hat eigene Running Gags.
- *Dauerhafte Team-Listen* – braucht Team-Identität und raumübergreifende Persistenz (D1/KV). Zu viel Aufwand für den Nutzen.
- *Live-Vorschläge der Spieler* – kann später als „Vorschlag an Host“ nachgerüstet werden; im MVP würde es nur moderiert werden müssen.

### Entscheidung B: Bei BINGO – ✅ **Weiterspielen + Platzierung**

- Alle sehen die Ansage („🎉 BINGO! Kevin – Platz 1“). Die Runde läuft weiter, es folgen Platz 2, 3 usw., bis jemand eine neue Runde startet.
- Kein raumübergreifender Highscore. Eine Rundenübersicht innerhalb desselben Raums ist erlaubt (M2), weil sie mit dem Raum gelöscht wird.

Verworfen:
- *Runde endet für alle beim ersten Bingo* – frustriert alle, die kurz davor waren, und Meetings dauern länger als eine Runde.
- *Dauerhafter Highscore über Meetings hinweg* – braucht Identität und Persistenz über den Raum hinaus. Das widerspricht „kein Login“.

### Entscheidung C: Abhaken – ✅ **Ehrensystem + Live-Feed**

- Jede Person markiert selbst. Jede Markierung und jedes Zurücknehmen erscheint im Feed für alle („Kevin hat „Synergie“ markiert“). Zurücknahmen werden als durchgestrichener Eintrag gezeigt. Das ist die soziale Kontrolle.
- Kein Bestätigungsmechanismus.

Verworfen:
- *Reines Ehrensystem ohne Feed* – zu wenig Interaktion, Schummeln bliebe unsichtbar.
- *Bestätigung durch ≥2 Spieler* – funktioniert nur mit vielen Spielern (nicht jeder hat jeden Begriff auf der Karte), bremst und braucht zusätzliche Logik und UI.

### Entscheidung D: Zugang – ✅ **Offen per Link/Raumcode**

- Kein Login, kein Cloudflare Access, kein Raum-Passwort.
- Ausgleich: Raum-Codes mit ~39,6 Bit Entropie, Rate-Limits auf Raum-Lookups, Beitritt und Raumerstellung, Kick durch den Host. In M2 kommt „Raum sperren“ dazu (keine neuen Beitritte mehr).

Verworfen:
- *Cloudflare Access* (Firmen-SSO) – schließt externe Meeting-Gäste aus und erfordert Zero-Trust-Setup.
- *Raum-Passwort* – zusätzliche Hürde, die beim Teilen im Meeting-Chat ohnehin mitgeteilt würde. Ein langer Code im Link leistet dasselbe.

### Entscheidung E: Design – ✅ **Entwurf 2 „Bingohalle“**

- Basis ist `designs/entwurf-2-bingohalle.html`: Neon-Schild, B-I-N-G-O-Kugeln über der Karte, Stempel beim Markieren, LED-Anzeigetafel mit „NOCH 1!“, Live-Ticker und eine laute BINGO-Feier.
- Der **Pssst-Modus** des Entwurfs ist der Tarnmodus aus §4.5. Er gehört schon in **M1**, weil die Bingohalle im Video-Call sonst auffällt. Die Wahl wird pro Gerät gespeichert.
- Die **Hallen-Anzeige** des Entwurfs wird die TV-/Beamer-Ansicht aus §4.6 (M2).
- Übernommen aus den anderen Entwürfen: der **Chef-Modus** aus Entwurf 1 als Boss-Taste (M2) und der Hinweis **„Steht auch auf deiner Karte“** aus Entwurf 3 (M2, §4.3).
- Beim Umsetzen zu beheben (aus `designs/README.md`):
  - Kontrast: Weiß auf dem pinken Stempel liegt nur bei ~4,6:1. Das Pink abdunkeln, bis der Abstand zu AA deutlich ist.
  - Schrift: Statt „Arial Black/Impact“ eine Display-Schrift **selbst hosten** (die CSP in §10 erlaubt nur `'self'`); auf den Feldern bleibt eine gut lesbare fette Textschrift.
  - Effekt-Budget: nur `transform` und `opacity` animieren, Glow-Schatten statisch lassen, alle Effekte unter `prefers-reduced-motion` und im Pssst-Modus aus. Auf einem schwachen Android-Gerät prüfen.
  - Raum-Code im Design von 4 Buchstaben auf das Format aus §3.2 (`K7MQ-4XZP`) umstellen.
- Nicht gewählt: Entwurf 1 „Corporate Camouflage“ und Entwurf 3 „Clean & Modern“ (Empfehlung des Design-Agenten).

---

## 3. Sessions / Räume

### 3.1 Lebenszyklus

```
            POST /api/rooms              Host: "Runde starten"
 (nichts) ─────────────────▶ LOBBY ─────────────────────────▶ PLAYING (Runde 1)
                               │                                   │
                               │                                   │ Host: "Neue Runde"
                               │                                   ▼
                               │                              PLAYING (Runde 2, 3, …)
                               │                                   │
                               └───────────────┬───────────────────┘
                                               │ 24 h ohne Aktivität, 7 Tage max.
                                               │ oder Host: "Raum schließen"
                                               ▼
                                           GELÖSCHT  (Alarm → Sockets schließen → storage.deleteAll())
```

- **Erstellen:** Der Host gibt Namen, optional Titel, Kartengröße und Begriffsauswahl ein → `POST /api/rooms` → Raum + Host-Spieler werden angelegt. Antwort: Code, Spieler-ID und Token.
- **Lobby:** Der Raum existiert, Leute treten bei und sehen die Spielerliste und den Teilen-Bereich. Der Host startet Runde 1 per Klick. Typischer Ablauf: Raum 2 Minuten vor dem Meeting anlegen, Link in den Chat, zu Meeting-Beginn starten.
- **Spätes Beitreten:** Wer während einer laufenden Runde beitritt, bekommt sofort eine Karte (kein Nachteil-Ausgleich, man hat eben Floskeln verpasst).
- **Runden:** „Neue Runde“ beendet die aktuelle Runde (Ergebnis wird archiviert) und verteilt neue Karten an **alle** Spieler, auch an gerade offline befindliche. Begriffs- und Größenänderungen wirken ab der nächsten Runde (Pool-Snapshot pro Runde).
- **Ablauf/Aufräumen:** TTL 24 h nach letzter Aktivität, harte Obergrenze 7 Tage. Umgesetzt über den DO-Alarm (§5.9). Der Host kann den Raum auch sofort schließen.

### 3.2 Raum-Code & Link

- **Alphabet:** `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (31 Zeichen, ohne `0 O 1 I L`).
- **Länge:** 8 Zeichen → 31⁸ ≈ 8,5·10¹¹ Kombinationen (~39,6 Bit). Erzeugung per `crypto.getRandomValues` mit Rejection Sampling.
- **Anzeige:** `K7MQ-4XZP`. Eingabe ist tolerant: Großbuchstaben erzwingen, Leerzeichen und Bindestriche entfernen, ungültige Zeichen freundlich ablehnen.
- **Link:** `https://<host>/r/K7MQ4XZP`. Ein Link genügt, der Code dient zum Abtippen (z. B. vom Beamer).
- **DO-Adressierung:** `env.ROOMS.jurisdiction("eu").getByName("K7MQ4XZP")`. Die EU-Jurisdiktion hält Ausführung und Daten in der EU (siehe §10). Die Jurisdiktion muss **vor dem ersten Deploy** feststehen, weil derselbe Name in einer anderen Jurisdiktion eine andere ID ergibt.
- **Kollisionen:** Der Worker erzeugt einen Code und ruft `stub.createRoom()` auf. Existiert der Raum schon, kommt `conflict` zurück, und der Worker versucht es mit neuem Code erneut (max. 5×).

### 3.3 Beitritt & Wiedererkennung (Reconnect)

1. Der Client öffnet `/r/K7MQ4XZP`. Liegt im `localStorage` ein Eintrag `bsb:v1:room:K7MQ4XZP` = `{ playerId, token, name, savedAt }`, verbindet er sich **direkt per WebSocket** und schickt `hello { token }`. Das ist der Resume-Pfad.
2. Ohne Token: `GET /api/rooms/:code` liefert die Vorschau (Titel, Spielerzahl, Phase). Danach folgt das Namensformular und `POST /api/rooms/:code/players`. Antwort: `{ playerId, token, name }`, die im `localStorage` gespeichert wird. Dann WebSocket + `hello`.
3. Der Server antwortet auf `hello` mit `welcome`: einem **vollständigen Snapshot** inklusive der **eigenen Karte der aktuellen Runde**. Gleicher Token ergibt dieselbe Karte, dieselben Markierungen und denselben Namen.

**Reconnect-Strategie im Client**

| Auslöser | Verhalten |
|---|---|
| `close` mit normalem/unklarem Code | Backoff 0,5 s → 1 → 2 → 4 → max. 10 s, ±30 % Jitter, Statusanzeige „Verbinde neu …“ |
| `visibilitychange` → sichtbar, `online`-Event | Sofort neu verbinden, falls nicht verbunden (Handy-Sperre, WLAN-Wechsel) |
| Heartbeat: Client sendet alle 25 s `"ping"` | Kommt nach 10 s kein `"pong"`, gilt die Verbindung als tot → schließen + reconnect |
| Close-Code `4001` (Token ungültig) | Token verwerfen → Namensformular |
| `4003` (gekickt) / `4004` (Raum geschlossen/abgelaufen) | Endbildschirm, kein Reconnect |
| `4400` (Protokollversion veraltet) | Hinweis „Neue Version – bitte neu laden“ |

- Nach jedem Reconnect kommt ein **voller Snapshot** statt Delta-Replay. Der Zustand ist klein (≈10–20 KB bei 50 Spielern), das ist robust und einfach.
- Während die Verbindung fehlt, ist Markieren gesperrt („offline – Markieren pausiert“). Eine Offline-Queue ist optional für M2.
- **Mehrere Tabs/Geräte** mit demselben Token sind erlaubt (max. 3 Sockets pro Spieler; der älteste wird bei Überschreitung mit `4009` geschlossen).
- **Gerätewechsel** (M2): Im eigenen Menü „Auf anderem Gerät fortsetzen“ zeigt einen QR-Code/Link `…/r/CODE#t=<token>`. Das Fragment wird nicht an den Server übertragen; der Client übernimmt den Token in den `localStorage` und entfernt das Fragment aus der URL.
- `localStorage`-Einträge älter als 7 Tage werden beim App-Start gelöscht. Ist `localStorage` blockiert, wird auf `sessionStorage` ausgewichen (Reload funktioniert dann, neuer Tab nicht).

### 3.4 Host-Rolle & Übergabe

| Aktion | Wer darf? |
|---|---|
| Runde starten / Neue Runde / Runde beenden | **Nur Host** (Bestätigungsdialog „Alle Karten werden neu gemischt“) |
| Begriffe hinzufügen/abwählen, Kartengröße, max. Spieler | Nur Host (wirkt ab nächster Runde) |
| Spieler entfernen (Kick), Host übertragen, Raum schließen | Nur Host |
| Raum sperren (M2) | Nur Host |

- **Explizite Übergabe:** Der Host wählt eine Person aus → `host:transfer`.
- **Automatische Übergabe:** Ist der Host **90 s** offline und mindestens ein anderer Spieler online, wird die am längsten anwesende Online-Person Host. Feed: „👑 Mia ist jetzt Host“. Die 90 s Karenz decken Reloads und kurze Funklöcher ab. Umgesetzt über den DO-Alarm, da `setTimeout` im DO die Hibernation verhindern würde.
- Kommt der alte Host zurück, bleibt er normaler Spieler (kein Hin-und-her). Der neue Host kann die Rolle zurückgeben.

---

## 4. Anzeige

### 4.1 Screens

| # | Route | Inhalt |
|---|---|---|
| 1 | `/` | „Raum erstellen“ · „Raum beitreten“ (Code-Eingabe) |
| 2 | `/` → Erstellen | Eigener Name (mit 🎲-Generator), Farbe/Emoji, optional Titel, Kartengröße, Begriffs-Editor: Standardliste mit Kategorien und Checkboxen, Textfeld „eigene Begriffe, einer pro Zeile“, Zähler „37 Begriffe aktiv (min. 24)“ |
| 3 | `/r/:code` (ohne Token) | Raumvorschau + Namensformular (🎲-Vorschlag vorausgefüllt) |
| 4 | `/r/:code` Lobby | Spielerliste, großer Code, „Link kopieren“, Host-Button „Runde starten“ |
| 5 | `/r/:code` Spiel | Eigene Karte (zentral) · Mitspieler · Feed · Kopfzeile mit Titel, Runde, Code, Menü |
| 6 | Overlay | BINGO-Ansage für alle; eigene Gewinnlinie hervorgehoben; „Du bist 2.!“ |
| 7 | Rundenwechsel | Ergebnisliste der alten Runde (Platzierungen + Zeit seit Rundenstart), dann neue Karte |
| 8 | `/r/:code/tv` (M2) | Beamer-/Screen-Share-Ansicht, nur lesend |

Layout: Auf Desktop Karte links, rechts eine Seitenleiste mit den Tabs Mitspieler und Feed. Auf Mobil Karte oben und ein Bottom-Sheet mit denselben Tabs. Eine 5×5-Karte muss auf 360 px Breite passen: Schrift per `clamp()`, `hyphens: auto` mit `lang="de"`, Begriffe maximal 48 Zeichen.

### 4.2 Was sieht man von den anderen?

| Detailstufe | Anzeige | Empfehlung |
|---|---|---|
| Zähler | „12/24 markiert“ | ✅ immer |
| Spannung | „noch 2 bis Bingo“; 🔥-Badge bei „noch 1“ | ✅ immer, der Fun-Faktor |
| Mini-Heatmap | 5×5-Punktraster mit markierten **Positionen**, ohne Begriffe | ✅ Standard an |
| Volle Karte der anderen | Begriffe + Markierungen | ❌ während der Runde; M2: „Karten aufdecken“ nach Rundenende |
| Platzierung | 🥇🥈🥉 + „Platz 4“ usw. | ✅ |
| Online-Status | Punkt grün/grau | ✅ |

Privatsphäre: Welche Begriffe jemand markiert, steht durch Entscheidung C ohnehin im Feed. Die Heatmap verrät nur Positionen. Das ist ein bewusster Kompromiss zwischen Spaß und Zurückhaltung.

### 4.3 Live-Feed

- Die letzten 50 Ereignisse (serverseitig werden 200 gehalten), neueste oben, einklappbar.
- Typen: beigetreten, umbenannt, **markiert**, **zurückgenommen** (durchgestrichener Originaleintrag), **BINGO**, Runde gestartet, Host gewechselt, Begriffe geändert.
- M2: 👍-Reaktion „hab ich auch gehört“ auf Markier-Einträge. M2: Hinweis „„Synergie“ steht auch auf deiner Karte!“ (rein clientseitig, kurzes Pulsieren des eigenen Feldes, **kein** Auto-Markieren).

### 4.4 BINGO-Ansage & Platzierungen

- Bei jedem Bingo erhalten alle ein Overlay für ca. 3 s: „🎉 BINGO! Kevin – Platz 1 (nach 23:41 min)“. Es lässt sich wegklicken und blockiert das Markieren nicht.
- Beim eigenen Bingo bleibt die Gewinnlinie dauerhaft hervorgehoben, dazu ein Banner „Du bist 2.!“.
- Konfetti und Animation nur, wenn weder `prefers-reduced-motion` noch der Tarnmodus aktiv sind. Ton ist standardmäßig **aus** (Opt-in, M3).

### 4.5 Tarnmodus (diskret im Meeting)

- Ein Schalter im Menü plus Tastenkürzel (z. B. `T`), in `localStorage` gespeichert.
- Wirkung: gedeckte Farben, keine Animationen, kein Konfetti, kein Ton, kompaktes Layout, Overlay wird zu einem dezenten Toast.
- M2: **„Boss-Taste“** (`Esc` doppelt) blendet eine neutrale Ansicht ein (z. B. eine schlichte „Notizen“-Seite). Zurück mit erneutem Tastendruck.
- Grundsatz: keine Browser-Notifications, kein Vibrieren (außer Opt-in beim eigenen Bingo).

### 4.6 TV-/Beamer-Ansicht (M2)

- `/r/:code/tv` verbindet sich als **Zuschauer** (`hello { spectator: true }`). Zuschauer haben keine Karte, zählen nicht als Spieler (max. 10 pro Raum) und brauchen keinen Token.
- Inhalt: großer Code + QR-Code, Rangliste mit Fortschrittsbalken, Feed, Bingo-Ansagen in groß. Gedacht für Screen-Share oder einen zweiten Bildschirm.

### 4.7 Barrierefreiheit

- Felder sind `<button aria-pressed>`, Pfeiltasten-Navigation im Raster, `Space`/`Enter` zum Markieren.
- Kontrast nach WCAG AA, Markierung nicht nur über Farbe (zusätzlich Symbol oder Muster). Bingo-Ansagen laufen über eine `aria-live`-Region.

---

## 5. Multi-User / Echtzeit

### 5.1 Architektur

```
 Browser (Preact SPA)                       Cloudflare
┌──────────────────────┐   HTTPS (Assets)   ┌─────────────────────────────────────────────┐
│ /, /r/:code, /tv     │ ─────────────────▶ │ Workers Static Assets (kostenlos, SPA-Mode) │
│                      │                    └─────────────────────────────────────────────┘
│ fetch /api/*         │ ─────────────────▶ ┌───────────────────────┐   RPC / fetch
│ WebSocket /api/…/ws  │ ═════════════════▶ │ Worker (Hono-Router)  │ ═══════════════▶ ┌──────────────────────────┐
└──────────────────────┘                    │ Rate-Limits, Origin-  │  getByName(code) │ RoomDO "K7MQ4XZP" (EU)   │
                                            │ Check, Validierung    │                  │ • SQLite: Raum, Spieler, │
                                            └───────────────────────┘                  │   Begriffe, Runden,      │
                                                                                       │   Karten, Events         │
                                                                                       │ • Hibernatable WS        │
                                                                                       │ • Alarm: TTL, Host-Check │
                                                                                       └──────────────────────────┘
```

- **Single Source of Truth:** Das `RoomDO` hält den gesamten Raumzustand. Es arbeitet single-threaded, verarbeitet also jede Nachricht nacheinander. Damit gibt es eine **eindeutige Reihenfolge** aller Markierungen und Bingos und keine Race Conditions.
- Der Worker ist dünn: Er routet, prüft Rate-Limits und den `Origin`, validiert HTTP-Bodies und leitet weiter. HTTP-Aktionen laufen als RPC-Methoden auf dem DO-Stub, der WebSocket-Upgrade über `stub.fetch(request)`.
- WebSockets werden im DO mit `ctx.acceptWebSocket()` (Hibernation-API) angenommen, nie mit `ws.accept()`. Ohne Nachrichten wird das DO aus dem Speicher entfernt, während die Verbindungen bestehen bleiben. Für hibernierende DOs fallen keine Duration-Kosten an.

### 5.2 HTTP-API

| Methode | Pfad | Zweck | Antworten |
|---|---|---|---|
| `POST` | `/api/rooms` | Raum + Host anlegen | `201 { code, playerId, token }` · `400` · `429` |
| `GET` | `/api/rooms/:code` | Vorschau für Beitrittsseite | `200 { code, title, phase, playerCount, maxPlayers, cardSize }` · `404` · `429` |
| `POST` | `/api/rooms/:code/players` | Beitreten | `201 { playerId, token, name, nameAdjusted }` · `404` · `409 room_full` · `400` · `429` |
| `GET` | `/api/rooms/:code/ws` | WebSocket-Upgrade → DO | `101` · `403` (Origin) · `404` · `426` |
| `GET` | `/api/health` | Monitoring | `200` |

Beispiel `POST /api/rooms`:

```json
{
  "host": { "name": "Proaktiver Pinguin", "color": "c03", "emoji": "🐧" },
  "settings": { "title": "Jour fixe Vertrieb", "cardSize": 5, "freeCenter": true, "maxPlayers": 50 },
  "terms": {
    "disabledDefaults": ["d012", "d040"],
    "custom": ["Das ist ein Prio-1-Thema", "Wir sind doch alle ein Team"]
  }
}
```

Die Standardliste ist im Client **und** im Worker gebündelt (`src/shared/data/default-terms.de.ts`, stabile IDs `d001…`). Beim Erstellen schreibt das DO die **Texte** in seine `terms`-Tabelle, damit spätere Änderungen an der Standardliste laufende Räume nicht verändern.

### 5.3 WebSocket-Protokoll

**Grundregeln**

- JSON-Textnachrichten, Feld `t` = Typ. Ausnahme Heartbeat: der reine Text `"ping"` wird vom Runtime per `setWebSocketAutoResponse` mit `"pong"` beantwortet, **ohne das DO aufzuwecken**.
- Die erste Nachricht muss `hello` sein. Davor gilt der Socket als `pending`; jede andere Nachricht führt zum Schließen mit `4001`. Der Token steht in der Nachricht, nicht in der URL, damit er nicht in Logs oder Referrern landet.
- Aktionen tragen eine Client-ID `cid`. Der Server antwortet dem Absender mit `ack { cid }` oder `error { cid, code }`. Die UI markiert optimistisch und rollt bei `error` zurück.
- Jede Raum-Broadcast-Nachricht trägt eine monoton steigende Sequenznummer `seq`. Der Client verwirft `seq ≤ lastSeq`. Bei einer Lücke (`seq > lastSeq + 1`) sendet er `resync`, und der Server antwortet mit einem neuen `welcome`.
- Eingehende Nachrichten über **4 KB** werden abgelehnt (`too_large`), obwohl die Plattform bis 32 MiB erlaubt.
- Protokollversion `v: 1` steht in `hello`. Ist sie inkompatibel, folgt `close(4400)`.

**Client → Server**

| `t` | Felder | Wer | Wirkung |
|---|---|---|---|
| `hello` | `v`, `token` \| `spectator: true` | alle | Authentifizierung → `welcome` |
| `mark` | `cid`, `round`, `cell` | Spieler | Feld markieren → Broadcast `marked` (+ ggf. `bingo`) |
| `unmark` | `cid`, `round`, `cell` | Spieler | Markierung zurücknehmen (nicht in Gewinnlinie) → `unmarked` |
| `rename` | `cid`, `name` | Spieler | → `player` (+ Feed) oder `error name_taken` |
| `avatar` | `cid`, `color`, `emoji` | Spieler | → `player` |
| `react` (M2) | `cid`, `refSeq`, `emoji` | Spieler | 👍 auf Feed-Eintrag |
| `resync` | – | alle | → `welcome` |
| `leave` | – | Spieler | Austritt (Name wird frei, Token ungültig) |
| `host:start` | `cid` | Host | Lobby → Runde 1 |
| `host:newRound` | `cid`, `settings?` | Host | Runde n beenden, Runde n+1 starten |
| `host:terms` | `cid`, `add[]`, `disable[]`, `enable[]` | Host | Pool ändern (ab nächster Runde) |
| `host:settings` | `cid`, `title?`, `cardSize?`, `freeCenter?`, `maxPlayers?` | Host | Einstellungen (ab nächster Runde) |
| `host:kick` | `cid`, `playerId` | Host | Spieler entfernen, Token widerrufen |
| `host:transfer` | `cid`, `playerId` | Host | Host-Rolle übergeben |
| `host:lock` (M2) | `cid`, `locked` | Host | Keine neuen Beitritte |
| `host:close` | `cid` | Host | Raum sofort löschen |

**Server → Client**

| `t` | An | Inhalt |
|---|---|---|
| `welcome` | einzeln | Vollständiger Snapshot inkl. **eigener Karte**, `seq` |
| `ack` / `error` | einzeln | `cid`, ggf. `code`, `message` |
| `player` | alle | Neuer oder geänderter Spieler (`PlayerSummary`) |
| `presence` | alle | `playerId`, `online` |
| `playerLeft` | alle | `playerId`, `reason: "left" \| "kicked"` |
| `marked` / `unmarked` | alle | Feed-Event + aktualisierter `progress` des Spielers |
| `bingo` | alle | `playerId`, `place`, `line`, `at`, `elapsedMs` |
| `roundStarted` | einzeln je Spieler (gleiche `seq`) | Rundendaten + **eigene neue Karte** |
| `roundEnded` | alle | Ergebnis der Runde |
| `room` | alle | Einstellungen, `hostId`, Begriffsanzahl, `locked` |
| `feed` | alle | Sonstige Feed-Events (Host-Wechsel, Begriffe geändert …) |

**Close-Codes:** `4001` Token ungültig/fehlend · `4003` gekickt · `4004` Raum geschlossen/abgelaufen · `4008` Rate-Limit/Protokollverstoß · `4009` durch neueren Socket ersetzt · `4400` Protokollversion.

**Fehlercodes (`error.code`):** `bad_request`, `too_large`, `not_authenticated`, `forbidden`, `round_not_running`, `stale_round`, `cell_invalid`, `cell_locked`, `name_invalid`, `name_taken`, `terms_invalid`, `pool_too_small`, `rate_limited`.

**JSON-Beispiele**

```json
// C→S
{ "t": "hello", "v": 1, "token": "q3Zk…43Zeichen…Yw" }
{ "t": "mark", "cid": "c17", "round": 2, "cell": 7 }
{ "t": "host:newRound", "cid": "c18", "settings": { "cardSize": 4 } }
```

```json
// S→C: welcome (gekürzt)
{
  "t": "welcome", "seq": 412,
  "you": { "playerId": "p_8k2m4x9q1z", "isHost": false },
  "room": { "code": "K7MQ4XZP", "title": "Jour fixe Vertrieb", "phase": "playing",
            "hostId": "p_2b7c…", "settings": { "cardSize": 5, "freeCenter": true, "maxPlayers": 50 },
            "termCount": 41, "locked": false },
  "round": { "no": 2, "startedAt": 1766312400000, "cardSize": 5, "freeCenter": true },
  "card": {
    "cells": [ { "id": "d003", "text": "Synergie" }, { "id": "c_x8k2", "text": "Das ist ein Prio-1-Thema" },
               "…", null, "…" ],
    "marks": 4210753, "place": null, "winningLine": null
  },
  "players": [
    { "id": "p_8k2m4x9q1z", "name": "Proaktiver Pinguin", "color": "c03", "emoji": "🐧",
      "isHost": false, "online": true,
      "progress": { "marked": 6, "cells": 24, "toBingo": 2, "grid": 4210753, "place": null } }
  ],
  "feed": [ { "seq": 411, "ts": 1766313790000, "type": "marked", "playerId": "p_2b7c…",
              "termText": "Du bist noch auf stumm", "cell": 12 } ]
}
```

`cells` ist zeilenweise (row-major) mit `null` für das Freifeld; `marks` und `grid` sind Bitmasken (Bit i = Feld i).

```json
// S→C: Broadcast nach einer Markierung
{ "t": "marked", "seq": 413,
  "ev": { "seq": 413, "ts": 1766313801000, "type": "marked", "playerId": "p_8k2m4x9q1z",
          "termId": "d003", "termText": "Synergie", "cell": 0 },
  "progress": { "playerId": "p_8k2m4x9q1z", "marked": 7, "cells": 24, "toBingo": 1, "grid": 4210755, "place": null } }

// S→C: Bingo (direkt danach, eigene seq)
{ "t": "bingo", "seq": 414, "playerId": "p_8k2m4x9q1z", "name": "Proaktiver Pinguin",
  "place": 2, "line": { "kind": "row", "index": 0 }, "at": 1766313801000, "elapsedMs": 1401000 }

// S→C: Fehler an Absender
{ "t": "error", "cid": "c17", "code": "stale_round", "message": "Diese Runde ist bereits vorbei." }
```

### 5.4 Kartengenerierung (serverseitig)

```ts
// src/shared/card.ts  (isomorph, unit-getestet)
export function generateCard(pool: TermId[], size: CardSize, freeCenter: boolean, seed: Uint32Array /*4×32 Bit*/): (TermId | null)[] {
  const rng = sfc32(seed);                       // kleiner, schneller Seeded-PRNG
  const center = freeCenter && size % 2 === 1 ? (size * size - 1) / 2 : -1;
  const need = size * size - (center >= 0 ? 1 : 0);
  if (pool.length < need) throw new Error("pool_too_small");
  const picked = partialFisherYates([...pool], need, rng); // need verschiedene Begriffe
  const cells: (TermId | null)[] = [];
  for (let i = 0, j = 0; i < size * size; i++) cells.push(i === center ? null : picked[j++]);
  return cells;
}
```

- **Seed:** 128 Bit aus `crypto.getRandomValues`, wird pro Karte gespeichert. Das macht Karten in Tests und beim Debugging reproduzierbar. Kein `Math.random()`.
- **Eindeutigkeit:** Jede Karte bekommt eine Signatur (Hash über `cells`). Kollidiert sie mit einer anderen Karte der Runde, wird neu gewürfelt. Bei ≥24 aus ≥36 Begriffen kommt das praktisch nie vor, die Prüfung kostet aber nichts.
- **Keine Wiederholung** eines Begriffs innerhalb einer Karte, da aus einem deduplizierten Pool ohne Zurücklegen gezogen wird.
- **Pool-Snapshot:** Beim Rundenstart werden die aktiven Begriffs-IDs in `rounds.pool_json` eingefroren. Späte Beitritte ziehen aus diesem Snapshot.

### 5.5 Bingo-Prüfung (serverseitig)

```ts
// src/shared/bingo.ts
export function lineMasks(size: CardSize): { line: Line; mask: number }[];   // N Zeilen, N Spalten, 2 Diagonalen
export function freeMask(size: CardSize, freeCenter: boolean): number;
export function evaluate(marks: number, size: CardSize, freeCenter: boolean) {
  const m = marks | freeMask(size, freeCenter);
  let toBingo = Infinity, completed: Line[] = [];
  for (const { line, mask } of lineMasks(size)) {
    const missing = popcount(mask & ~m);
    if (missing === 0) completed.push(line);
    toBingo = Math.min(toBingo, missing);
  }
  return { completed, toBingo };
}
```

- Nach jedem `mark` berechnet der Server `evaluate()`. Wird `completed` zum ersten Mal nicht leer, gilt: `place = winners.length + 1`, `bingoAt = now`. Danach werden `marked` und `bingo` gebroadcastet.
- Platzierungen sind **eindeutig** (keine Gleichstände), weil das DO Nachrichten seriell verarbeitet. Es zählt die Verarbeitungsreihenfolge beim Server, nicht die Uhr des Clients.
- Gewinnbedingung im MVP: eine vollständige Linie. Nur das **erste** Bingo zählt für die Platzierung; weitere Linien werden nicht gewertet (Modi „2 Linien“ und „Blackout“ in M3).
- **Zurücknehmen:** erlaubt (Fehlklick), aber Felder einer Gewinnlinie sind nach dem Bingo gesperrt (`cell_locked`). Die Platzierung bleibt also konsistent.
- Der Client berechnet `evaluate()` nur zur Anzeige mit (Highlight). Maßgeblich ist der Server.

### 5.6 Reihenfolge & Konsistenz

- Pro eingehender Nachricht gilt: validieren → Zustand in SQLite schreiben → `seq++` → broadcasten → `ack`. Kein `await` zwischen Zustandsänderung und Broadcast, damit nichts dazwischenkommt. Die SQLite-API im DO ist synchron. Mehrere Writes werden gebündelt (`ctx.storage.transactionSync` o. ä.; Atomaritätsdetails beim Implementieren in der Storage-API-Doku prüfen).
- `mark` enthält `round`. Passt sie nicht zur laufenden Runde, folgt `stale_round` (z. B. ein Klick genau beim Rundenwechsel).
- Markieren ist idempotent: Ein schon markiertes Feld erneut zu markieren bringt nur ein `ack`, kein Event.

### 5.7 Limits & Rate-Limiting

| Ebene | Regel |
|---|---|
| Worker: `POST /api/rooms` | 5 / 60 s pro IP (Workers Rate Limiting Binding) |
| Worker: `GET /api/rooms/:code`, `POST …/players` | 100 / 60 s pro IP (Binding `RL_JOIN`). Kollegen teilen oft eine Büro-/VPN-IP: 50 Personen × (Info + Beitritt) = 100. |
| Worker: WS-Upgrade inkl. Reconnects | 300 / 60 s pro IP (eigenes Binding `RL_WS`), damit ein Reconnect-Sturm nach einem Deploy niemanden aussperrt |
| DO: pro Socket | Token-Bucket 10 Nachrichten/s, Burst 20. `mark`/`unmark` max. 5/s, `rename` 3/min, `react` 1/s, `host:*` 2/s. Überschreitung → `error rate_limited`; nach 3 Verstößen in 60 s → `close(4008)` |
| DO: Spieler pro Raum | Standard 50, einstellbar bis 100 (`room_full`) |
| DO: Sockets | max. 3 pro Spieler, max. 10 Zuschauer, max. 20 `pending` (ältester wird geschlossen) |
| DO: Begriffe | max. 100 eigene Begriffe pro Raum, max. 200 im Pool, je 2–48 Zeichen |
| Nachrichtengröße | max. 4 KB eingehend (App-Regel) |

- Das Rate-Limit-Binding zählt pro Cloudflare-Standort und ist **ungefähr** (laut Doku sind Überschreitungen möglich). Der Schlüssel ist die IP aus `CF-Connecting-IP`; IPs werden **nicht** gespeichert. Erlaubte Perioden sind nur 10 s oder 60 s.
- Plattformgrenzen sind weit entfernt: bis 32.768 Hibernation-WebSockets pro DO, Soft-Limit ~1.000 Requests/s pro DO.
- Die Token-Buckets liegen nur im Speicher. Nach einer Hibernation sind sie zurückgesetzt; das ist unkritisch, weil Hibernation erst nach Inaktivität eintritt.

### 5.8 Hibernation, Eviction & Persistenz

**Was liegt wo?**

| Ort | Inhalt | Überlebt Hibernation/Eviction? |
|---|---|---|
| SQLite (DO-Storage) | Raum-Meta, Spieler (Token-Hash), Begriffe, Runden, Karten inkl. Markierungen, Event-Ringpuffer (200) | ✅ |
| WebSocket-Attachment (`serializeAttachment`, max. 16 KB) | `{ connId, playerId \| null, role: "pending" \| "player" \| "spectator", since }` | ✅ (solange der Socket lebt) |
| DO-Alarm (genau einer pro DO) | Nächster Termin für TTL-Prüfung bzw. Host-Check | ✅ |
| Speicher (Klassenfelder) | Caches, Rate-Limit-Buckets | ❌ wird aus SQLite/Attachments neu aufgebaut |

**Regeln für den DO-Code**

- **Kein `setTimeout`/`setInterval`**, denn offene Timer verhindern die Hibernation. Alles Zeitgesteuerte läuft über den einen Alarm (Multiplexing: `nextAlarm = min(TTL-Prüfung, Host-Check)`).
- Im Konstruktor nur `setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping","pong"))` und billige Initialisierung. Nach dem Aufwachen läuft der Konstruktor erneut.
- **Kein Storage-Write bei Lookups unbekannter Codes:** Ein DO, das nie schreibt, existiert nach dem Herunterfahren nicht mehr. Deshalb wird das Schema **nur in `createRoom()`** angelegt (`CREATE TABLE IF NOT EXISTS …`, `schema_version` in `meta`). `getInfo()`, `addPlayer()` und `fetch()` prüfen zuerst lesend, ob `meta` existiert, und antworten sonst mit `404`. Geratene Codes erzeugen damit keinen Speichermüll (per Test absichern, siehe §11).
- **Presence:** `webSocketClose`/`webSocketError` führt zu „offline“, wenn der Spieler keinen weiteren Socket hat. Stille Abbrüche (Handy weg, NAT-Timeout) erkennt das DO über `ctx.getWebSocketAutoResponseTimestamp(ws)`: Bei jeder Verarbeitung und im Alarm werden Sockets ohne Pong seit mehr als 75 s geschlossen und als offline gemeldet.
- Mit `compatibility_date ≥ 2026-04-07` beantwortet die Runtime Close-Frames automatisch. Mit `≥ 2026-02-24` löscht `deleteAll()` auch den Alarm.
- **Deploys/Restarts:** DOs werden gelegentlich neu gestartet, z. B. bei Code-Updates. Clients müssen jederzeit mit Abbrüchen rechnen; der Reconnect plus Snapshot (§3.3) deckt das ab.

**SQLite-Schema (DO-intern)**

```sql
CREATE TABLE IF NOT EXISTS meta    (key TEXT PRIMARY KEY, value TEXT NOT NULL);           -- room JSON, seq, schema_version, last_activity_at
CREATE TABLE IF NOT EXISTS players (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
                                    name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
                                    color TEXT NOT NULL, emoji TEXT, joined_at INTEGER NOT NULL,
                                    last_seen_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active');
CREATE TABLE IF NOT EXISTS terms   (id TEXT PRIMARY KEY, text TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
                                    source TEXT NOT NULL, enabled INTEGER NOT NULL, added_by TEXT);
CREATE TABLE IF NOT EXISTS rounds  (no INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, ended_at INTEGER,
                                    card_size INTEGER NOT NULL, free_center INTEGER NOT NULL, pool_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cards   (round_no INTEGER NOT NULL, player_id TEXT NOT NULL, seed TEXT NOT NULL,
                                    cells_json TEXT NOT NULL, marks INTEGER NOT NULL DEFAULT 0,
                                    bingo_at INTEGER, place INTEGER, line_json TEXT,
                                    PRIMARY KEY (round_no, player_id));
CREATE TABLE IF NOT EXISTS events  (seq INTEGER PRIMARY KEY, round_no INTEGER, ts INTEGER NOT NULL,
                                    type TEXT NOT NULL, player_id TEXT, payload_json TEXT NOT NULL);
```

Gekickte Spieler bekommen `status = 'kicked'`; ihr Name wird frei, ihr Token ist wertlos. `events` wird nach jedem Insert auf die letzten 200 Einträge gekürzt. `last_activity_at` wird höchstens alle 5 Minuten geschrieben, um Writes zu sparen.

### 5.9 Aufräumen per Alarm

```ts
async alarm() {
  const now = Date.now();
  const room = this.loadRoom();                     // null → Storage leer, nichts zu tun
  if (!room) return;
  if (now >= room.lastActivityAt + TTL_24H || now >= room.createdAt + MAX_7D || room.closing) {
    for (const ws of this.ctx.getWebSockets()) ws.close(4004, "room expired");
    await this.ctx.storage.deleteAll();             // löscht ab compat 2026-02-24 auch den Alarm
    return;
  }
  this.closeStaleSockets(now);                      // Auto-Response-Timestamp > 75 s
  this.maybeAutoTransferHost(now);                  // Host > 90 s offline?
  await this.ctx.storage.setAlarm(this.nextAlarmTime(now));
}
```

Der erste Alarm wird in `createRoom()` gesetzt. Geht der Host offline, wird der Alarm bei Bedarf auf `now + 90 s` vorgezogen.

---

## 6. Namensvergebung

### 6.1 Regeln

| Aspekt | Regel |
|---|---|
| Länge | 2–32 Grapheme (Zählung per `Intl.Segmenter`, Fallback auf Codepoints) |
| Normalisierung | Unicode NFKC, `trim`, Mehrfach-Leerzeichen → eins |
| Verboten | Steuerzeichen, Zero-Width-Zeichen (U+200B–U+200F, U+2060, U+FEFF), Bidi-Overrides (U+202A–U+202E, U+2066–U+2069), mehr als 2 kombinierende Zeichen pro Basiszeichen („Zalgo“), Zeilenumbrüche |
| Erlaubt | Buchstaben aller Schriften, Ziffern, Leerzeichen, `- _ . ' ! ? &` und Emoji |
| Eindeutigkeits-Schlüssel | `nameKey = NFKC → toLocaleLowerCase("de") → ß→ss → Leer-/Satzzeichen entfernen`. „Kevin“, „kevin “ und „K.evin“ kollidieren also. |
| Kollision beim **Beitritt** | Automatisches Suffix: „Kevin“ → „Kevin 2“ (`nameAdjusted: true`). Die UI zeigt „Name war vergeben – du bist jetzt „Kevin 2“ (ändern)“. Der Beitritt bleibt reibungslos. |
| Kollision bei **Umbenennung** | Ablehnen (`name_taken`) mit Vorschlag. Wer bewusst umbenennt, soll bewusst wählen. |
| Reservierung | Namen offline gegangener Spieler bleiben reserviert, solange der Raum lebt (Reconnect per Token). `leave` und Kick geben den Namen frei. |
| Umbenennen | Jederzeit, max. 3/min, Feed: „Kevin heißt jetzt „Agile Ameise““ |

### 6.2 Zufallsnamen-Generator („🎲“)

- Format **Adjektiv + Tier** mit korrekter deutscher Adjektivendung (starke Deklination, Nominativ ohne Artikel): maskulin `-er`, feminin `-e`, neutral `-es`. Beispiele: „Proaktiver Pinguin“, „Agile Ameise“, „Disruptives Alpaka“.
- Daten (Anhang B): Adjektiv-**Stämme** (nur regelmäßig deklinierbare, also keine „-el/-er“-Stämme wie „flexibel“) und Tiere mit Genus und passendem Emoji.
- In 70 % der Fälle bevorzugt der Generator eine **Alliteration** (gleicher Anfangsbuchstabe), wenn möglich. Ergebnis ≤ 28 Zeichen.
- Er läuft im Client (sofortiges Würfeln). Das Tier-Emoji wird als Avatar-Vorschlag mitgeliefert. Eindeutigkeit sichert der Server über das Suffix ab.

### 6.3 Avatar

- **Farbe:** feste Palette mit 12 kontrastgeprüften Farben (`c01`…`c12`). Der Server vergibt die am wenigsten genutzte, der Nutzer kann ändern. Doppelte Farben sind erlaubt.
- **Emoji:** Auswahl aus einer kuratierten Liste (~40 Tier- und Büro-Emoji). Der Server prüft gegen die Liste, so gibt es keine beliebigen Emoji-Sequenzen.

### 6.4 Identität ↔ Token

- `playerId` ist **öffentlich** (`p_` + 10 Zeichen base32) und in allen Broadcasts zu sehen.
- `token` ist **geheim**: 32 Byte Zufall, base64url. Der Server speichert nur `SHA-256(token)` als `token_hash`.
- Der Name ist nur ein Anzeigeattribut. Die Identität hängt **ausschließlich** am Token. Wer den Token verliert (Browserdaten gelöscht, anderes Gerät ohne Übergabe-Link), tritt als neue Person bei; die alte Identität bleibt offline mit ihrem Namen reserviert. Der Host kann sie kicken, um den Namen freizugeben.

### 6.5 XSS & Darstellung

- Gespeichert wird der normalisierte **Rohtext**, nicht HTML-escaped. Escaping passiert beim Rendern: Preact setzt Text als Textknoten. `dangerouslySetInnerHTML` ist im Projekt verboten (Lint-Regel).
- Defense in Depth: CSP und Security-Header über `_headers` in den Static Assets (§10).

---

## 7. Begriffspool

### 7.1 Standardliste

- 100 deutsche Begriffe (Anhang A) in 5 Kategorien: Buzzwords, Video-Call-Pannen, Meeting-Floskeln, Agil & Corporate, Zeit & Orga. Kategorien dienen nur der Gruppierung im Editor.
- Die Liste ist versioniert im Code (`default-terms.de.ts`, IDs `d001…`). IDs werden nie wiederverwendet; entfernte Begriffe behalten ihre ID als „retired“.

### 7.2 Raumspezifische Ergänzungen (Entscheidung A)

- Beim Erstellen werden Standardbegriffe abgewählt und eigene hinzugefügt (Textfeld, ein Begriff pro Zeile). Später geht das im Host-Menü, wirksam ab der nächsten Runde.
- Eigene Begriffe: 2–48 Zeichen, Normalisierung wie bei Namen (ohne Emoji-Einschränkung), max. 100 pro Raum.

### 7.3 Duplikate

- Dedupe-Schlüssel: `NFKC → lower("de") → ß→ss → Satzzeichen und Leerraum entfernen`. „Lass uns das offline besprechen!“ und „lass uns das Offline besprechen“ sind damit gleich.
- Duplikate werden beim Hinzufügen abgelehnt („steht schon drin“), auch gegenüber abgewählten Standardbegriffen. Die UI bietet dann an, den vorhandenen Begriff wieder zu aktivieren.
- Innerhalb einer Karte kommt nie ein Begriff doppelt vor (§5.4).

### 7.4 Kartengrößen & Mindestgröße des Pools

| Größe | Freifeld | Felder mit Begriff | Hartes Minimum | Empfohlen (Warnung darunter) |
|---|---|---|---|---|
| **5×5** (Standard) | ja, Mitte | 24 | 24 | ≥ 40 |
| 4×4 | nein (keine Mitte) | 16 | 16 | ≥ 28 |
| 3×3 („Schnell-Bingo“) | optional, Standard **aus** | 9 (8) | 9 (8) | ≥ 18 |

Begründung der Empfehlung: Ist der Pool genau so groß wie die Karte, haben alle **dieselben** Begriffe, nur anders angeordnet. Dann bingot der Raum fast gleichzeitig. Mit 40+ Begriffen unterscheiden sich die Karten spürbar. Die Standardliste allein erfüllt alle Empfehlungen.

Kartengröße und Freifeld sind Raumeinstellungen (beim Erstellen und vor jeder neuen Runde). Die Logik ist generisch für N ∈ {3, 4, 5}.

---

## 8. Datenmodell (TypeScript)

```ts
// src/shared/model.ts
export type RoomCode = string;   // kanonisch "K7MQ4XZP"
export type PlayerId = string;   // "p_8k2m4x9q1z"
export type TermId   = string;   // "d042" (Standard) | "c_x8k2" (eigener Begriff)
export type CardSize = 3 | 4 | 5;
export type Line = { kind: "row" | "col"; index: number } | { kind: "diag"; index: 0 | 1 };

export interface RoomSettings {
  title: string | null;          // max. 60 Zeichen
  cardSize: CardSize;
  freeCenter: boolean;           // nur bei ungerader Größe wirksam
  maxPlayers: number;            // 2–100, Standard 50
}

export interface Room {
  code: RoomCode;
  createdAt: number;
  lastActivityAt: number;
  phase: "lobby" | "playing";
  hostId: PlayerId;
  settings: RoomSettings;
  currentRound: number;          // 0 = Lobby
  seq: number;                   // letzte vergebene Event-Sequenz
  locked: boolean;               // M2
  schemaVersion: number;
}

export interface Term {
  id: TermId;
  text: string;
  key: string;                   // Dedupe-Schlüssel
  source: "default" | "custom";
  enabled: boolean;
  addedBy: PlayerId | null;
}

export interface Player {
  id: PlayerId;
  name: string;
  nameKey: string;
  color: string;                 // "c01".."c12"
  emoji: string | null;
  joinedAt: number;
  lastSeenAt: number;
  status: "active" | "kicked";
}
// Nur serverseitig: tokenHash: string

export interface Progress {
  playerId: PlayerId;
  marked: number;                // ohne Freifeld
  cells: number;                 // Felder mit Begriff
  toBingo: number;               // 0 = Bingo
  grid: number;                  // Bitmaske markierter Positionen inkl. Freifeld
  place: number | null;
}

export interface PlayerSummary {
  id: PlayerId; name: string; color: string; emoji: string | null;
  isHost: boolean; online: boolean;
  progress: Progress | null;     // null = (noch) keine Karte in dieser Runde
}

export interface Round {
  no: number;
  startedAt: number;
  endedAt: number | null;
  cardSize: CardSize;
  freeCenter: boolean;
  poolTermIds: TermId[];         // Snapshot beim Rundenstart
  winners: { playerId: PlayerId; place: number; at: number; line: Line }[];
}

export interface Card {
  roundNo: number;
  playerId: PlayerId;
  seed: string;                  // 128 Bit hex
  cells: (TermId | null)[];      // row-major, null = Freifeld
  marks: number;                 // Bitmaske
  bingoAt: number | null;
  place: number | null;
  winningLine: Line | null;
}

interface EventBase { seq: number; ts: number; round: number | null }
export type RoomEvent = EventBase & (
  | { type: "joined";       playerId: PlayerId }
  | { type: "left";         playerId: PlayerId; reason: "left" | "kicked" }
  | { type: "renamed";      playerId: PlayerId; from: string; to: string }
  | { type: "marked";       playerId: PlayerId; termId: TermId; termText: string; cell: number }
  | { type: "unmarked";     playerId: PlayerId; termId: TermId; termText: string; cell: number; refSeq: number }
  | { type: "bingo";        playerId: PlayerId; place: number; line: Line; elapsedMs: number }
  | { type: "roundStarted"; round: number }
  | { type: "roundEnded";   round: number }
  | { type: "hostChanged";  from: PlayerId; to: PlayerId; reason: "transfer" | "auto" }
  | { type: "termsChanged"; added: number; disabled: number; enabled: number }
  | { type: "reaction";     playerId: PlayerId; refSeq: number; emoji: string }   // M2
);

export interface SocketAttachment {
  connId: string;
  playerId: PlayerId | null;
  role: "pending" | "player" | "spectator";
  since: number;
}
```

Protokollnachrichten (`ClientMessage`, `ServerMessage`) liegen als diskriminierte Unions plus Valibot-Schemas in `src/shared/protocol.ts`. Client und Worker nutzen **dieselben** Schemas.

---

## 9. Tech-Stack & Projektstruktur

### 9.1 Stack

| Bereich | Wahl | Begründung |
|---|---|---|
| Sprache | TypeScript (`strict`) | Gemeinsame Typen und Schemas für Client und Server |
| Hosting | **Ein Worker + Workers Static Assets** | Cloudflare empfiehlt Workers statt Pages für neue Projekte. Asset-Requests sind kostenlos und unbegrenzt; SPA-Fallback ist eingebaut. |
| Realtime/State | Durable Object `RoomDO`, **SQLite-Backend**, Hibernation-API | Auf dem Free Plan sind nur SQLite-DOs verfügbar; ein Objekt pro Raum ergibt natürliche Isolation |
| Datenbank | – | Siehe §9.4 |
| HTTP-Router | **Hono** | Klein, Workers-nativ, Middleware für Validierung und Fehler. Für 5 Routen ginge auch ein eigener Router. |
| Validierung | **Valibot** | Klein und tree-shakebar; Schemas werden geteilt |
| Frontend | **Preact + @preact/signals**, eigene CSS-Custom-Properties | Sehr kleines Bundle, React-ähnliches API, Signals passen gut zu WebSocket-Updates. Keine UI-Bibliothek. |
| Build/Dev | **Vite + `@cloudflare/vite-plugin` 1.x** | Ein Dev-Server mit HMR; Worker und DO laufen lokal in `workerd`. Version 2.x liest keine Wrangler-Konfiguration mehr und verlangt `cloudflare.config.ts`; deshalb bewusst auf 1.x festgelegt (Stand 21.12.2026: 1.72.3). |
| CLI/Config | **Wrangler** (`wrangler.jsonc`) | Ausgereift, unterstützt vom Vitest-Plugin und von `wrangler-action`. Die neue `cf`-CLI (`cloudflare.config.ts`) war laut Changelog im Nov. 2026 noch RC; später per `cf migrate` umstellbar (Offene Frage 13). |
| Tests | Vitest, `@cloudflare/vitest-plugin`, Playwright, optional fast-check | §11 |
| Lint/Format | Biome (alternativ ESLint + Prettier) | Ein Tool, schnell |
| Paketmanager | pnpm | Schnell, Lockfile |

Verworfen: **React** (größeres Bundle ohne Mehrwert hier), **Svelte 5** (ebenfalls gut, aber Preact ist für die meisten Teams vertrauter), **Vanilla** (WebSocket-State plus mehrere Screens würden schnell unübersichtlich).

### 9.2 Ordnerstruktur (ein Paket, kein Workspace nötig)

```
bullshit-bingo/
├─ docs/PLAN.md
├─ designs/                      # Design-Entwürfe (nicht Teil des Builds)
├─ index.html                    # Vite-Einstieg
├─ public/
│  └─ _headers                   # CSP & Security-Header für Static Assets
├─ src/
│  ├─ shared/                    # isomorph: Client + Worker
│  │  ├─ model.ts                # Interfaces (§8)
│  │  ├─ protocol.ts             # Message-Unions + Valibot-Schemas, PROTOCOL_VERSION
│  │  ├─ card.ts                 # sfc32, Fisher-Yates, generateCard
│  │  ├─ bingo.ts                # lineMasks, evaluate, popcount
│  │  ├─ names.ts                # normalize, validate, nameKey, generateName
│  │  ├─ terms.ts                # normalize, termKey, dedupe
│  │  ├─ roomcode.ts             # generate, parse, format
│  │  └─ data/
│  │     ├─ default-terms.de.ts  # Anhang A
│  │     ├─ name-words.de.ts     # Anhang B
│  │     └─ palette.ts           # Farben, Emoji-Liste
│  ├─ worker/
│  │  ├─ index.ts                # Hono-App, Rate-Limits, Origin-Check, Routing → DO; export { RoomDO }
│  │  ├─ room-do.ts              # class RoomDO extends DurableObject (RPC + WS + alarm)
│  │  ├─ store.ts                # SQLite-Schema, Migrationen, Queries (typisiert)
│  │  ├─ handlers/               # je WS-Nachrichtentyp eine Funktion (mark.ts, host.ts, …)
│  │  ├─ broadcast.ts            # Fan-out, seq-Vergabe
│  │  └─ ratelimit.ts            # Token-Bucket pro Socket
│  └─ client/
│     ├─ main.tsx
│     ├─ router.tsx              # /, /r/:code, /r/:code/tv
│     ├─ net/ws-client.ts        # Reconnect, Heartbeat, seq-Tracking, cid/ack
│     ├─ state/store.ts          # Signals-Store, Reducer für ServerMessages
│     ├─ storage.ts              # localStorage-Tokens
│     ├─ screens/                # Home, Create, Join, Lobby, Game, Tv
│     ├─ components/             # Card, Cell, PlayerList, MiniGrid, Feed, BingoOverlay, ShareBox, NameField …
│     └─ styles/                 # tokens.css (aus gewähltem Design), base.css
├─ test/
│  ├─ unit/                      # shared/*: Karten, Bingo, Namen, Begriffe, Codes, Schemas
│  ├─ worker/                    # DO-Integration mit @cloudflare/vitest-plugin
│  └─ e2e/                       # Playwright
├─ wrangler.jsonc
├─ vite.config.ts
├─ vitest.config.ts              # zwei Projekte: unit (node) + worker (cloudflareTest)
├─ playwright.config.ts
├─ tsconfig.json                 # + tsconfig.worker.json / tsconfig.client.json
├─ biome.json
└─ .github/workflows/
   ├─ ci.yml
   └─ deploy.yml
```

### 9.3 Konfigurationsskizzen

```jsonc
// wrangler.jsonc
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "bullshit-bingo",
  "main": "./src/worker/index.ts",
  "compatibility_date": "2026-12-21",          // ≥ 2026-04-07: Auto-Close-Reply; ≥ 2026-02-24: deleteAll löscht Alarm
  "upload_source_maps": true,
  "observability": { "enabled": true },
  "assets": {
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",   // /r/:code → index.html, ohne Worker-Aufruf
    "run_worker_first": ["/api/*"]                       // nur die API ruft den Worker auf
  },
  "durable_objects": {
    "bindings": [{ "name": "ROOMS", "class_name": "RoomDO" }]
  },
  // Neuer deklarativer Weg (seit 06/2026). Falls Vite-/Vitest-Plugin `exports` noch nicht
  // unterstützen, stattdessen: "migrations": [{ "tag": "v1", "new_sqlite_classes": ["RoomDO"] }]
  "exports": {
    "RoomDO": { "type": "durable-object", "storage": "sqlite" }
  },
  "ratelimits": [
    { "name": "RL_CREATE", "namespace_id": "1001", "simple": { "limit": 5,  "period": 60 } },
    { "name": "RL_JOIN",   "namespace_id": "1002", "simple": { "limit": 30, "period": 60 } }
  ],
  "vars": { "ALLOWED_ORIGINS": "https://bullshit-bingo.<subdomain>.workers.dev" }
}
```

```ts
// vite.config.ts
import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { cloudflare } from "@cloudflare/vite-plugin";
export default defineConfig({ plugins: [preact(), cloudflare()] });
```

```ts
// vitest.config.ts (Ausschnitt: Worker-Projekt)
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
});
```

```ts
// src/worker/index.ts (Skizze)
const room = (env: Env, code: string) => env.ROOMS.jurisdiction("eu").getByName(code);

app.post("/api/rooms", rateLimit("RL_CREATE"), validate(CreateRoomSchema), async (c) => {
  for (let i = 0; i < 5; i++) {
    const code = generateRoomCode();
    const res = await room(c.env, code).createRoom(c.req.valid("json"));
    if (res.ok) return c.json({ code, ...res.value }, 201);
  }
  return c.json({ error: "try_again" }, 503);
});
app.get("/api/rooms/:code/ws", rateLimit("RL_JOIN"), checkOrigin, (c) =>
  room(c.env, parseRoomCode(c.req.param("code"))).fetch(c.req.raw));
```

```ts
// src/worker/room-do.ts (Skizze)
export class RoomDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // KEIN Schema-Setup hier (siehe §5.8)
  }
  async createRoom(input: CreateRoomInput) { /* exists? → conflict; ensureSchema(); insert…; setAlarm */ }
  async getInfo() { /* exists? sonst null – nur lesen */ }
  async addPlayer(input: JoinInput) { /* Name, Token, ggf. Karte */ }
  async fetch(req: Request) {
    if (!this.exists()) return new Response(null, { status: 404 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ connId: newId(), playerId: null, role: "pending", since: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) { /* Größe → JSON → Valibot → Rate-Limit → handler */ }
  async webSocketClose(ws: WebSocket, code: number, reason: string) { /* Presence */ }
  async alarm() { /* §5.9 */ }
}
```

### 9.4 Braucht es D1 oder KV? – **Nein**

| Bedarf | Gelöst durch |
|---|---|
| Raumzustand, Spieler, Karten, Markierungen, Feed | SQLite im jeweiligen `RoomDO` |
| Standard-Begriffsliste | Im Code gebündelt (Client + Worker) |
| Eindeutigkeit der Raum-Codes | `getByName(code)` + Existenzprüfung im DO (§3.2) |
| Team-Listen / globaler Highscore / Accounts | Entfallen durch Entscheidungen A, B, D |
| Rate-Limiting | Workers Rate Limiting Binding (ohne eigenen Speicher) |
| Admin-Einblick in einen Raum | Dashboard „Data Studio“ für SQLite-DOs; DO-Logs/Traces lassen sich nach Instanz-ID filtern |
| Liste aller Räume | Nicht benötigt (bewusst kein Raumverzeichnis) |

Ergebnis: **Durable-Object-Storage ist der einzige Datenspeicher.** Weniger Bindings, weniger Kosten, keine Konsistenzprobleme zwischen zwei Speichern.

---

## 10. Sicherheit & Missbrauch

| Risiko | Maßnahme |
|---|---|
| Raum-Codes erraten | 31⁸ ≈ 8,5·10¹¹ Codes; Lookup und Join sind auf 100/min, WS-Upgrades auf 300/min pro IP limitiert. Bei z. B. 10 aktiven Räumen liegt die Trefferwahrscheinlichkeit pro Versuch bei ~1,2·10⁻¹¹. Schadenspotenzial: jemand spielt ungebeten mit → Host kickt; M2 „Raum sperren“. |
| Speichermüll durch geratene Codes | Lookups schreiben nie (§5.8) |
| Raum-Spam | `POST /api/rooms` 5/min pro IP; Räume verfallen automatisch |
| Token-Diebstahl | 256-Bit-Token, nur gehasht gespeichert, nicht in URLs (außer im Fragment beim Gerätewechsel, das sofort entfernt wird). `Referrer-Policy: no-referrer`, damit der Raum-Link nicht über den Referrer abfließt. |
| Cross-Site WebSocket Hijacking | Worker prüft `Origin` beim Upgrade gegen `ALLOWED_ORIGINS`; zusätzlich ist das Token in `hello` nötig |
| Nachrichten-Flut | Token-Bucket pro Socket, 4-KB-Grenze, Schließen nach wiederholten Verstößen (§5.7) |
| Ungültige Eingaben | Valibot-Schemas für **jede** HTTP- und WS-Nachricht; unbekannte Felder werden verworfen |
| XSS / Unicode-Tricks | Rendern nur als Text, Unicode-Bereinigung (§6.1), CSP |
| Host-Missbrauch | Bewusst akzeptiert (Spaß-App). Der Host kann nur den eigenen Raum beeinflussen. |
| Kick-Umgehung | Gekickte Person kann mit neuem Namen erneut beitreten (keine IP-Bans, da keine IPs gespeichert) → M2 „Raum sperren“ |

**`public/_headers`**

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
```

(`connect-src 'self'` deckt in aktuellen Browsern `wss:` auf demselben Host ab. Im Test prüfen; notfalls `wss://<host>` ergänzen.)

**Datenschutz:** Gespeichert werden nur selbst gewählte Spitznamen und Spielzustand. Keine IP-Adressen, keine Cookies (nur `localStorage` für den Token, technisch notwendig). Löschung nach spätestens 24 h Inaktivität bzw. 7 Tagen. DO-Ausführung und -Speicherung in der **EU-Jurisdiktion**; die DO-ID selbst wird laut Doku für Abrechnung und Debugging auch außerhalb geloggt. Eine kurze Datenschutzseite gehört dazu. Ob ein Consent-Banner entfällt, sollte rechtlich bestätigt werden; dieser Plan ist keine Rechtsberatung.

---

## 11. Teststrategie

### 11.1 Unit-Tests (Vitest, Node) – `src/shared/*`

| Modul | Fälle |
|---|---|
| `card.ts` | Gleicher Seed ergibt gleiche Karte; richtige Feldanzahl für 3/4/5; Freifeld genau in der Mitte (nur ungerade + Flag); keine Duplikate; `pool_too_small`; Verteilung grob gleichmäßig (χ²-Test über 10.000 Karten, Toleranz großzügig) |
| `bingo.ts` | Alle Zeilen, Spalten und beide Diagonalen für N = 3/4/5; Freifeld zählt; `toBingo` korrekt; keine falschen Positiven. **Property-Test** (fast-check): `completed.length > 0 ⇔ ∃ Linie vollständig markiert` |
| `names.ts` | NFKC, Bidi- und Zero-Width-Zeichen entfernt, Zalgo abgelehnt, Längen-Grenzen (Grapheme), `nameKey`-Kollisionen, Suffix-Vergabe („Kevin“ → „Kevin 2“ → „Kevin 3“), Generator: korrekte Endung je Genus für **alle** Kombinationen, Länge ≤ 28 |
| `terms.ts` | Dedupe-Schlüssel, Längengrenzen, Ablehnung von Duplikaten |
| `roomcode.ts` | Alphabet, Länge, `parse("k7mq 4xzp")` → `K7MQ4XZP`, Ablehnung von `O`/`0`/`I` |
| `protocol.ts` | Jede Nachricht: gültige Beispiele werden akzeptiert, kaputte/übergroße/unbekannte Typen abgelehnt |

### 11.2 Integrationstests (Worker + DO) – `@cloudflare/vitest-plugin`

> Hinweis: Das Paket hieß bis Aug. 2026 `@cloudflare/vitest-pool-workers`; seit v1 heißt es **`@cloudflare/vitest-plugin`** (gleiche API). Storage ist **pro Testdatei** isoliert, nicht pro Test. Jeder Test nutzt deshalb einen eigenen Raum-Code.

- **HTTP:** `POST /api/rooms` → 201; Raum-Info; Join mit Namenskollision → `nameAdjusted`; `room_full`; 404 für unbekannte Codes.
- **Kein Storage bei Lookup:** `GET /api/rooms/UNBEKANNT` → 404; danach per `listDurableObjectIds` bzw. `runInDurableObject` sicherstellen, dass kein Storage angelegt wurde.
- **WebSocket-Flows:** Über `exports.default.fetch(…, { headers: { Upgrade: "websocket" } })` → `response.webSocket.accept()`. Geprüft wird: `hello` → `welcome` mit eigener Karte; `mark` von A erscheint als `marked` bei B; `seq` monoton.
- **Bingo & Platzierung:** 3 Sockets, Karten über deterministische Test-Seeds (nur in der Testumgebung). B und dann C vervollständigen Linien → Plätze 1 und 2 in dieser Reihenfolge; `cell_locked` bei Unmark in der Gewinnlinie.
- **Reconnect:** Socket schließen, mit gleichem Token erneut `hello` → gleiche Karte und Markierungen; Token eines gekickten Spielers → `4001`/`4003`.
- **Eviction/Hibernation:** `evictDurableObject(stub)`; danach `mark` auf einem bestehenden Socket bzw. neues `hello` → Zustand aus SQLite vollständig da (Attachment-basierte Zuordnung funktioniert).
- **Alarm/Cleanup:** `runDurableObjectAlarm(stub)` mit manipulierter `lastActivityAt` → Sockets bekommen `4004`, Storage ist leer. Host-Auto-Übergabe nach simulierten 90 s.
- **Rate-Limits:** 30 schnelle `mark` → `rate_limited`, danach `4008`.
- **Host-Rechte:** `host:*` von einem Nicht-Host → `forbidden`.

### 11.3 E2E (Playwright, 2–3 parallele Browser)

- Ein Test, drei Browser-Kontexte (Host, Anna, Ben) gegen den lokalen Dev-Server (`vite dev` mit Cloudflare-Plugin) bzw. `vite preview`. Ablauf: Host erstellt Raum → Anna und Ben öffnen den Link → alle sehen 3 Spieler → Host startet → Anna markiert ihre Gewinnlinie (Test-Hook für deterministische Karten, nur aktiv bei `ALLOW_TEST_HOOKS=1`, im Produktions-Build ausgeschlossen) → **alle drei** sehen das BINGO-Overlay mit „Platz 1“ → Ben lädt neu → gleiche Karte → Host „Neue Runde“ → Karten ändern sich.
- Weitere Szenarien: Namenskollision beim Beitritt; Offline/Online (`context.setOffline(true/false)`) → Reconnect-Anzeige und Snapshot; Mobil-Viewport (360×740) für das Karten-Layout; Tarnmodus deaktiviert Overlay-Animationen.
- Browser: Chromium in CI. WebKit/Firefox nightly oder manuell vor Releases.

### 11.4 Manuelle Checks vor jedem Release

Echtes Meeting mit 5+ Personen, Handy sperren und entsperren, WLAN ↔ Mobilfunk wechseln, Screen-Share der TV-Ansicht (M2).

---

## 12. CI/CD (GitHub Actions)

**`ci.yml`** – bei jedem Pull Request und Push:

1. `pnpm install --frozen-lockfile`
2. `biome check` · `tsc -b` (Typecheck für Client und Worker) · `wrangler types --check` (falls verfügbar, sonst Diff gegen generierte Typen)
3. `vitest run` (Unit + Worker-Projekte)
4. `vite build`
5. `playwright install --with-deps chromium` · `playwright test` (startet den Dev-/Preview-Server über `webServer` in der Playwright-Config)
6. Bei Fehlern Playwright-Report als Artefakt hochladen

**`deploy.yml`** – bei Push auf `main`, nach erfolgreicher CI:

```yaml
name: Deploy
on:
  push:
    branches: [main]
concurrency: { group: deploy, cancel-in-progress: false }
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v6
        with: { node-version: 24, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm build
      - uses: cloudflare/wrangler-action@v4
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}     # Token-Vorlage „Edit Cloudflare Workers“, auf 1 Account beschränkt
          accountId: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

- Secrets als GitHub-Repository-Secrets, nie im Repo.
- Optional (M2): Preview-Deployments pro PR über Workers Previews (`wrangler preview --name pr-<n>`). Vorher klären, ob Previews eigene DO-Namespaces nutzen oder Produktionsdaten teilen (nicht verifiziert).
- Rollback: `wrangler rollback` bzw. Versions-UI im Dashboard. Das Protokoll ist versioniert (`v`), damit alte Clients nach einem Deploy sauber zum Neuladen aufgefordert werden (`4400`).

---

## 13. Kosten (Workers Free Plan)

**Free-Plan-Grenzen (verifiziert, Reset täglich 00:00 UTC):**

| Ressource | Free-Limit |
|---|---|
| Worker-Requests | 100.000 / Tag (Static-Asset-Requests sind kostenlos und unbegrenzt, solange der Worker nicht vorab läuft) |
| Worker-CPU | 10 ms pro Request |
| DO-Requests | 100.000 / Tag |
| DO-Duration | 13.000 GB-s / Tag |
| DO-SQLite gelesene Zeilen | 5 Mio. / Tag |
| DO-SQLite geschriebene Zeilen | 100.000 / Tag |
| DO-Speicher | 5 GB gesamt |

Bei Überschreitung schlagen DO-Operationen mit Fehler fehl (keine Kosten). Der Worker liefert bei mehr als 100k Requests/Tag den Fehler 1027.

**Schätzung:** 30 Personen, **3 Meetings à 60 min pro Tag** (großzügig):

| Posten | pro Meeting | pro Tag | Anteil am Free-Limit |
|---|---|---|---|
| Worker-Requests (API: Create, Info, Join, WS-Upgrades inkl. Reconnects) | ~150 | ~450 | < 1 % |
| DO-Requests: RPC + WS-Upgrades | ~120 | ~360 | |
| DO-Requests: eingehende WS-Nachrichten (≈30 × 30 Marks/Unmarks/Sonstiges) | ~900 | ~2.700 | |
| DO-Requests: Heartbeat-`ping` **(Worst Case, falls mitgezählt)** | 30 × 144 = ~4.300 | ~13.000 | |
| **DO-Requests gesamt (Worst Case 1:1)** | | **~16.000** | **~16 %** |
| DO-Requests (bei 20:1-Abrechnung von WS-Nachrichten, Pings nicht gezählt) | | ~500 | < 1 % |
| DO-Duration (Worst Case: DO die ganze Stunde wach, 128 MB) | 460 GB-s | ~1.400 GB-s | ~11 % |
| DO-Duration realistisch (Hibernation, ~5 ms je Nachricht) | < 1 GB-s | < 5 GB-s | ≈ 0 % |
| SQLite-Zeilen geschrieben (~2–3 je Mark + Events + Joins) | ~2.500 | ~7.500 | ~8 % |
| Speicher | < 100 KB/Raum, nach 24 h gelöscht | – | ≈ 0 % |

**Fazit:** Selbst im Worst Case nutzen 30 Personen mit 3 Meetings pro Tag unter 20 % des Free Plans. Erst ab etwa 150–200 gleichzeitig spielenden Personen täglich sollte man über **Workers Paid** nachdenken (5 USD/Monat inkl. 10 Mio. Requests und 30 Mio. CPU-ms, plus DO-Kontingente).

---

## 14. Meilensteine

### M1 – MVP („ein Meeting spielbar“)

- Raum erstellen: Name + 🎲-Generator, Farbe, optional Titel, Kartengröße 3/4/5, Begriffs-Editor (Standardliste abwählen + eigene Begriffe), Mindestgrößen-Prüfung
- Raum-Code + Link, „Link kopieren“
- Beitreten per Link/Code, Namensregeln inkl. Auto-Suffix, Token in `localStorage`
- Lobby → Host startet Runde → neue Runde jederzeit (Host)
- `RoomDO` mit SQLite, Hibernation-WS, Protokoll v1 (ohne `react`, `host:lock`, Zuschauer)
- Markieren/Zurücknehmen, Live-Feed (inkl. Durchstreichen), Fortschritt (Zähler, „noch X“, Mini-Heatmap), Online-Status
- Serverseitige Bingo-Prüfung, Platzierungen, Overlay für alle, Gewinnlinie gesperrt
- Reconnect (Backoff, Visibility/Online-Events, Heartbeat, Snapshot), mehrere Tabs
- Host: Kick, Übertragen, Auto-Übergabe, Raum schließen
- Rate-Limits (Binding + DO), Origin-Check, Größenlimit, Unicode-Bereinigung, `_headers`
- Alarm-Cleanup (24 h / 7 d), EU-Jurisdiktion
- Pssst-Modus (= Tarnmodus): keine Animationen, gedeckte Farben, BINGO nur als kleines Banner
- Tests: Unit komplett, DO-Integration (Kernflows), 1 Playwright-Test mit 3 Browsern; CI + Deploy auf `workers.dev`
- Design: Entwurf 2 „Bingohalle“ inkl. der Korrekturen aus Entscheidung E

### M2 – Komfort & Show

- TV-/Beamer-Ansicht `/r/:code/tv` mit QR-Code, Zuschauer-Rolle
- Umbenennen + Emoji-Avatar im Spiel
- 👍-Reaktionen auf Feed-Einträge, Hinweis „steht auch auf deiner Karte“
- Rundenergebnis-Screen mit „Karten aufdecken“, raumlokale Rangliste über Runden (verfällt mit dem Raum)
- „Raum sperren“, „Auf anderem Gerät fortsetzen“ (Token-Link)
- Boss-Taste, Offline-Queue für Markierungen
- A11y-Feinschliff, WebKit/Firefox-E2E, PR-Previews
- Optional: Custom Domain

### M3 – Extras

- Gewinnmodi: 2 Linien, Blackout (volle Karte), Ecken
- Opt-in-Soundpack, Vibration beim eigenen Bingo
- Themen-Presets („Agile“, „Vertrieb“, „IT-Betrieb“) als zusätzliche, im Code gebündelte Listen; Englisch (i18n)
- Teilen des Rundenergebnisses als Bild
- Design-Varianten/Theme-Umschalter (falls mehrere Entwürfe gefallen)

Nicht geplant (durch A/B/D ausgeschlossen): Accounts, dauerhafte Team-Listen, globaler Highscore, Passwörter, Cloudflare Access.

---

## 15. Offene Fragen (mit empfohlenem Default)

| # | Frage | Empfohlener Default |
|---|---|---|
| 1 | Domain: `*.workers.dev` oder eigene Domain? | `workers.dev` für den Start, Custom Domain optional in M2 |
| 2 | TTL eines Raums | 24 h nach letzter Aktivität, max. 7 Tage |
| 3 | Max. Spieler pro Raum | 50 (einstellbar bis 100) |
| 4 | Wer darf eine neue Runde starten? | Nur Host; bei Abwesenheit greift die Auto-Übergabe nach 90 s |
| 5 | Standard-Kartengröße / Freifeld-Beschriftung | 5×5 mit Freifeld „BULLSHIT ☕“ (Text kommt aus dem Design) |
| 6 | Startet Runde 1 automatisch? | Nein, Lobby + Host-Klick |
| 7 | Zählen weitere Linien nach dem ersten Bingo? | Nein (nur erste Linie zählt; Modi in M3) |
| 8 | Zurücknehmen nach Bingo | Erlaubt, außer bei Feldern der Gewinnlinie |
| 9 | Sollen Zurücknahmen im Feed erscheinen? | Ja, als durchgestrichener Originaleintrag |
| 10 | Dürfen Spieler (nicht nur der Host) Begriffe ergänzen? | Nein im MVP (Entscheidung A). M2-Option „Vorschlag an Host“ nur bei Bedarf. |
| 11 | Eigene Karte der anderen sichtbar? | Nein während der Runde, nur Mini-Heatmap; Aufdecken nach Rundenende (M2) |
| 12 | EU-Jurisdiktion für DOs | Ja, vor dem ersten Deploy festlegen (nachträglich nicht ohne Datenverlust änderbar) |
| 13 | Wrangler oder neue `cf`-CLI? | Vorerst Wrangler mit Vite-Plugin 1.x. `cf` ist inzwischen 1.2.0 und das Vite-Plugin 2.x setzt darauf; Umstieg per `cf migrate` als eigener Schritt nach M1 |
| 14 | Ton / Konfetti standardmäßig? | Ton aus, Konfetti an (außer Tarnmodus/`reduced-motion`) |
| 15 | Sprache | Nur Deutsch im MVP |
| 16 | Welcher Design-Entwurf? | ✅ Entschieden: Entwurf 2 „Bingohalle“ (Entscheidung E) |
| 17 | Max. Länge eines Begriffs | 48 Zeichen (passt auf 5×5 am Handy) |
| 18 | Automatische Bingo-Erkennung oder „BINGO!“-Knopf? | Automatisch. Ein optionaler „BINGO rufen“-Knopf als reiner Spaß-Effekt ist möglich (M3). |

---

## 17. Halle: Raumliste, Rangliste, Admin (Nachtrag 22.12.2026)

Neue Wünsche nach M1, vom Nutzer entschieden:

| Thema | Entscheidung |
|---|---|
| Raumliste | Jeder sieht alle offenen Räume auf der Startseite und tritt mit einem Klick bei (mit dem zuletzt benutzten Namen). |
| Rangliste | Dauerhaft über alle Räume und Meetings, **pro Name** (`nameKey`). Punkte: 1. Platz 3, 2. Platz 2, 3. Platz 1; dazu Siege, 2./3. Plätze und Bingos. Ein Bingo zählt nur, wenn die Runde mindestens N Spieler mit Karte hatte (Standard 2, einstellbar). |
| Admin | Passwortgeschützt. Darf: Standard-Begriffe pflegen, Räume moderieren (schließen, Spieler entfernen), Rangliste verwalten (löschen, zusammenführen, zurücksetzen), Standardwerte für neue Räume setzen (Kartengröße, Freifeld, max. Spieler, Ablaufzeit, Mindestspieler für die Rangliste). |

Verworfen: Rangliste pro Gerät (Handy und Laptop wären zwei Spieler), monatlich zurückgesetzt, nur pro Raum.

### 17.1 Architektur

- **HallDO**: ein zusätzliches SQLite-Durable-Object als Singleton (Name `hall`, gleiche Jurisdiktion wie die Räume). Es hält Raumverzeichnis, Rangliste, die globale Begriffsliste (beim ersten Zugriff aus `default-terms.de.ts` befüllt) und die Standardwerte.
- **Räume melden an die Halle** (ohne die eigene Verarbeitung zu blockieren): Anlegen, Beitritt, Austritt, Host-Wechsel, Rundenstart, Aktivität, Schließen/Ablauf sowie jedes Bingo mit Platz und Spielerzahl der Runde. Die Halle zählt jedes Bingo genau einmal (Schlüssel Raum + Runde + Spieler).
- **Raum anlegen** holt Begriffe und Standardwerte aus der Halle; Admin-Änderungen gelten nur für neue Räume.
- **Öffentliche Lesezugriffe** (`/api/config`, `/api/rooms`, `/api/leaderboard`) haben ein eigenes großzügiges Rate-Limit und einen kurzen Zwischenspeicher pro Isolate, weil die Startseite alle 5 s nachlädt und Kollegen oft eine IP teilen.
- **Admin-Anmeldung**: Passwort als Cloudflare-Secret `ADMIN_PASSWORD` (lokal `.dev.vars`). Nach dem Login ein zustandsloses, signiertes Token (12 h), im Browser nur in `sessionStorage`. Ohne Secret ist der Admin-Bereich aus (503).
- Schnittstelle: Block „Hall“ in `src/shared/api.ts`.

### 17.2 Bewusste Kompromisse

- **Namensklau**: Wer einen fremden Namen benutzt, sammelt Punkte für diesen Eintrag. Der Admin kann Einträge löschen oder zusammenführen.
- **Öffentliche Raumliste**: Raum-Codes müssen nicht mehr erraten werden; Kick durch Host oder Admin bleibt der Schutz. Die schwer erratbaren Codes bleiben trotzdem, für Links.
- **Solo-Punkte**: Ein Raum mit nur einer Person zählt nicht (Mindestspieler, Standard 2).

---

## 16. Quellen

Alle Cloudflare-Angaben wurden am 21.12.2026 über die Cloudflare-Doku-Suche bzw. Context7 geprüft:

- Durable Objects – WebSockets & Hibernation: https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- DurableObjectState-API (`acceptWebSocket`, 32.768 WS/DO, Tags, `setWebSocketAutoResponse`, `getWebSocketAutoResponseTimestamp`): https://developers.cloudflare.com/durable-objects/api/state/
- Lifecycle (Hibernation-Bedingungen, kein `setTimeout`, 10 s Idle, Eviction, Restarts): https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/
- Rules of Durable Objects (`serializeAttachment`, `deleteAll`): https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
- DO-Limits (WS-Nachricht 32 MiB eingehend, Speicher, CPU, ~1.000 req/s Soft-Limit): https://developers.cloudflare.com/durable-objects/platform/limits/
- DO-Pricing inkl. Free-Plan-Limits, 20:1-WS-Abrechnung, Duration nur ohne Hibernation: https://developers.cloudflare.com/durable-objects/platform/pricing/
- SQLite-DOs auf dem Free Plan (seit 07.04.2025): https://developers.cloudflare.com/changelog/post/2025-04-07-durable-objects-free-tier/
- DO Release Notes (WS-Nachrichten 32 MiB, `getByName`): https://developers.cloudflare.com/durable-objects/release-notes/
- `exports`-Feld (deklarative DO-Klassen, seit 06/2026): https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/ · https://developers.cloudflare.com/changelog/post/2026-06-30-declarative-do-class-exports/
- Wrangler-Konfiguration (`exports`, `migrations`, `assets`): https://developers.cloudflare.com/workers/wrangler/configuration/
- Storage entfernen / leere DOs existieren nicht weiter: https://developers.cloudflare.com/durable-objects/best-practices/access-durable-objects-storage/
- `deleteAll()` löscht Alarm (compat ≥ 2026-02-24): https://developers.cloudflare.com/changelog/post/2026-02-24-deleteall-deletes-alarms/
- Compatibility Flags (`web_socket_auto_reply_to_close` ab 2026-04-07): https://developers.cloudflare.com/workers/configuration/compatibility-flags/
- Data Location / Jurisdiktion `eu`: https://developers.cloudflare.com/durable-objects/reference/data-location/
- Namespace-API (`getByName`, `jurisdiction`): https://developers.cloudflare.com/durable-objects/api/namespace/
- Workers Static Assets & SPA-Routing, `run_worker_first`: https://developers.cloudflare.com/workers/static-assets/ · https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/
- Static-Assets-Abrechnung (kostenlos, Hinweis zu `run_worker_first` auf Free): https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- Workers Best Practices („Static Assets statt Pages für neue Projekte“): https://developers.cloudflare.com/workers/best-practices/
- Workers Limits (100k Requests/Tag, 10 ms CPU auf Free): https://developers.cloudflare.com/workers/platform/limits/
- Workers Pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Workers Paid 5 USD/Monat (Changelog 25.11.2026): https://developers.cloudflare.com/changelog/post/2026-11-25-activate-pay-as-you-go-cli-mcp/
- Rate Limiting Binding (Perioden 10/60 s, ungefähr pro Standort): https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- Cloudflare Vite Plugin (GA, DOs in Dev): https://developers.cloudflare.com/changelog/post/2025-04-08-vite-plugin/ · https://developers.cloudflare.com/workers/local-development/
- Vitest-Integration (Umbenennung zu `@cloudflare/vitest-plugin`, Isolation pro Datei, `cloudflareTest`): https://developers.cloudflare.com/workers/testing/vitest-integration/ · https://developers.cloudflare.com/changelog/post/2026-08-19-vitest-plugin/ · https://developers.cloudflare.com/workers/testing/vitest-integration/isolation-and-concurrency/
- DO-Tests (`runInDurableObject`, `runDurableObjectAlarm`, `evictDurableObject`): https://developers.cloudflare.com/durable-objects/examples/testing-with-durable-objects/
- GitHub Actions / `wrangler-action@v4`: https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/
- `cf`-CLI vs. Wrangler: https://developers.cloudflare.com/cf/ · https://developers.cloudflare.com/cf/wrangler/
- Data Studio für SQLite-DOs / DO-Logs nach Instanz-ID filtern: https://developers.cloudflare.com/changelog/post/2025-10-16-durable-objects-data-studio/ · https://developers.cloudflare.com/changelog/post/2026-07-24-durable-object-instance-observability/
- Cloudflare Access für Workers (nur für die verworfene Option D): https://developers.cloudflare.com/changelog/post/2026-08-14-workers-access/

### Nicht verifiziert / beim Implementieren prüfen

1. Ob **eingehende WebSocket-Nachrichten** auf dem **Free Plan** gegen die 100.000 DO-Requests/Tag zählen und ob dort ebenfalls das **20:1-Verhältnis** gilt. Die Doku nennt das nur für die Paid-Spalte; §13 rechnet deshalb mit dem Worst Case 1:1.
2. Ob **Auto-Response-Pings** (`setWebSocketAutoResponse`) als DO-Request zählen. Verifiziert ist nur, dass sie keine Duration erzeugen und das DO nicht aufwecken.
3. Ob das **Rate Limiting Binding auf dem Free Plan** verfügbar ist (die Doku nennt keine Plan-Einschränkung). Fallback: Rate-Limit pro Socket im DO + kleines `RateLimiterDO` pro IP-Hash.
4. Ob `@cloudflare/vite-plugin` und `@cloudflare/vitest-plugin` das neue **`exports`**-Feld schon unterstützen. Fallback ist `migrations` mit `new_sqlite_classes`.
5. Speicherlimit pro DO auf dem Free Plan (Tabelle nennt 10 GB, FAQ laut Abruf 1 GB). Für uns irrelevant (< 100 KB pro Raum).
6. Verhalten hibernierter WebSockets bei **Deploys** (Annahme: Verbindungsabbruch → Client-Reconnect).
7. Verfügbarkeit von **`Intl.Segmenter`** im Workers-Runtime (Fallback: Codepoints zählen).
8. Isolation von DO-Daten bei **Workers Previews**.
9. Ob die **`cf`-CLI** zum Projektstart GA ist (letzter gefundener Stand: `1.0.0-rc.5`, Nov. 2026).
10. Dass ein **rein lesender** Zugriff (`sqlite_master`-Abfrage) auf ein unbekanntes DO keinen Speicher hinterlässt. Laut Doku plausibel („wer nie schreibt, existiert nach dem Herunterfahren nicht“), wird per Integrationstest abgesichert.
11. Atomarität mehrerer SQL-Writes je Nachricht (`transactionSync` o. Ä.) in der Storage-API-Doku nachlesen.
12. Nicht-Cloudflare-Bibliotheken (Preact, Hono, Valibot, Playwright, fast-check, Biome) wurden nicht gegen aktuelle Doku geprüft. Versionen beim Setup festlegen.

---

## Anhang A – Starter-Begriffsliste (Deutsch, 100 Begriffe)

**Buzzwords (d001–d016)**
1. Synergie
2. Paradigmenwechsel
3. Low Hanging Fruits
4. Win-win-Situation
5. Mindset
6. Disruptiv
7. Skalierbar
8. Best Practice
9. Game Changer
10. Quick Win
11. Deep Dive
12. Big Picture
13. Mehrwert
14. Ganzheitlich
15. Learnings
16. „Da könnte man doch KI nehmen“

**Video-Call-Pannen (d017–d030)**
17. „Du bist noch auf stumm“
18. „Könnt ihr meinen Bildschirm sehen?“
19. „Hört ihr mich?“
20. „Sorry, ich war auf mute“
21. „Du bist eingefroren“
22. „Ich hab dich kurz verloren“
23. „Mein Internet spinnt heute“
24. Kind oder Haustier im Bild
25. Zwei reden gleichzeitig
26. „Kannst du die Folie nochmal zurück?“
27. „Ich muss gleich in den nächsten Call“
28. Jemand vergisst, sich stummzuschalten
29. „Wer ist da gerade beigetreten?“
30. Echo / Rückkopplung

**Meeting-Floskeln (d031–d046)**
31. „Lass uns das offline besprechen“
32. „Lass uns das parken“
33. „Ich nehme das mal mit“
34. „Kurz zum Kontext …“
35. „Da bin ich ganz bei dir“
36. „Gute Frage!“
37. „Nur ganz kurz …“
38. „Habt ihr noch Fragen?“
39. „Lass uns einen Schritt zurückgehen“
40. „Das haben wir schon immer so gemacht“
41. „Am Ende des Tages …“
42. „Wer schreibt Protokoll?“
43. „Hast du meine Mail bekommen?“
44. „Dazu sollten wir mal ein Meeting machen“
45. „Ich muss da nochmal Rücksprache halten“
46. „Spannend!“

**Agil & Corporate (d047–d056)**
47. „Wir müssen die Leute abholen“
48. Alignment
49. Commitment
50. Stakeholder
51. Iterativ
52. MVP
53. Roadmap
54. Pain Points
55. „Out of the Box denken“
56. „Auf dem gleichen Stand sein“

**Zeit & Orga (d057–d064)**
57. „Wir sind etwas über der Zeit“
58. „Zeitnah“
59. „ASAP“
60. Next Steps
61. Action Item
62. „Dafür hab ich gerade keine Bandbreite“
63. „Auf dem Schirm haben“
64. „Kurz syncen“


**Ergänzt am 22.12.2026 (d065–d100)**

*Buzzwords:* Nachhaltig · Transformation · Ökosystem · Use Case · Leuchtturmprojekt · Customer Journey · Silo-Denken · Das ist kein Sprint, das ist ein Marathon

*Video-Call-Pannen:* Ich teile mal kurz meinen Screen · Falscher Bildschirm geteilt · Jemand isst vor der Kamera · Benachrichtigungston im Call · Ist das hier aufgenommen? · Kann jemand den Link in den Chat schreiben? · Virtueller Hintergrund verschluckt jemanden · Alle Kameras aus

*Meeting-Floskeln:* Eine kurze Frage noch … · Um das nochmal zusammenzufassen … · Ich spiele mal Advocatus Diaboli · Lass uns das nicht zerreden · Agenda? Welche Agenda? · Ich glaube, wir meinen dasselbe · Wer hat da den Hut auf? · Ich bin da leidenschaftslos

*Agil & Corporate:* Story Points · Das ist nicht in Scope · Ownership · Flaschenhals · Das Budget ist eingefroren · Lass uns einen Workshop dazu machen

*Zeit & Orga:* Das Meeting hätte eine Mail sein können · Ich hab um halb einen Hard Stop · Lass uns einen Folgetermin machen · Ich schicke nachher eine Zusammenfassung · Wir haben noch fünf Minuten · Kurzer Reminder

## Anhang B – Wortlisten für den Namensgenerator

**Adjektiv-Stämme** (Endung: m `-er`, f `-e`, n `-es`):
proaktiv, agil, disruptiv, skalierbar, nachhaltig, effizient, innovativ, synergetisch, dynamisch, motiviert, zertifiziert, priorisiert, eskaliert, fokussiert, vernetzt, digital, kreativ, pragmatisch, strategisch, transparent, iterativ, resilient, datengetrieben, lösungsorientiert, visionär, hybrid, optimiert, zeitnah, crossfunktional, abgeholt, geboostet

Nur Stämme mit regelmäßiger Deklination aufnehmen (keine „-el“/„-er“-Stämme wie „flexibel“, keine undeklinierbaren Anglizismen wie „lean“). Kombinationen über 28 Zeichen (z. B. „Crossfunktionaler Tintenfisch“) filtert der Generator heraus.

**Tiere** (Genus, Emoji):

| Tier | Genus | Emoji | | Tier | Genus | Emoji |
|---|---|---|---|---|---|---|
| Pinguin | m | 🐧 | | Ameise | f | 🐜 |
| Dachs | m | 🦡 | | Eule | f | 🦉 |
| Hamster | m | 🐹 | | Giraffe | f | 🦒 |
| Igel | m | 🦔 | | Schnecke | f | 🐌 |
| Koala | m | 🐨 | | Schildkröte | f | 🐢 |
| Otter | m | 🦦 | | Kuh | f | 🐄 |
| Panda | m | 🐼 | | Ziege | f | 🐐 |
| Waschbär | m | 🦝 | | Hummel | f | 🐝 |
| Biber | m | 🦫 | | Robbe | f | 🦭 |
| Delfin | m | 🐬 | | Alpaka | n | 🦙 |
| Flamingo | m | 🦩 | | Faultier | n | 🦥 |
| Pfau | m | 🦚 | | Nashorn | n | 🦏 |
| Tintenfisch | m | 🐙 | | Rentier | n | 🦌 |
| Uhu | m | 🦉 | | Zebra | n | 🦓 |
| Esel | m | 🐴 | | Chamäleon | n | 🦎 |
| Fuchs | m | 🦊 | | Känguru | n | 🦘 |

Beispiele: Proaktiver Pinguin · Agile Ameise · Disruptiver Dachs · Effizienter Esel · Innovativer Igel · Synergetische Schnecke · Kreativer Koala · Zertifiziertes Zebra · Abgeholtes Alpaka · Fokussiertes Faultier.
