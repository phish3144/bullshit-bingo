# Bullshit-Bingo

Multi-User-Bingo für Meetings: Jede Person bekommt eine eigene Karte mit typischen Meeting-Floskeln, markiert, was gesagt wird, und alle im Raum sehen Fortschritt, Live-Feed und Platzierungen. Läuft auf Cloudflare Workers mit einem Durable Object pro Raum.

- Live: https://bullshit-bingo.f3x.workers.dev
- Konzept und Architektur: [`docs/PLAN.md`](docs/PLAN.md)
- Designentwürfe (gewählt: Entwurf 2 „Bingohalle“): [`designs/`](designs/)

## Entwickeln

Voraussetzungen: Node 22, pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

Startet Vite mit Worker und Durable Object lokal (Miniflare). Mit `?mock` an der URL läuft das Frontend gegen simulierte Mitspieler, ohne Backend.

## Prüfen

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

```bash
pnpm test:e2e
```

- `pnpm test`: Unit-Tests (Spiellogik, Namen, Begriffe, Protokoll) und Worker-Integrationstests (HTTP, WebSocket, Host-Rechte, Ablauf).
- `pnpm test:e2e`: Playwright mit drei Browsern gegen den Dev-Server. Vite erlaubt nur einen Dev-Server pro Projekt, also vorher `pnpm dev` beenden.

## Deploy

```bash
pnpm run deploy
```

Baut und deployt per Wrangler. Der Deploy-Workflow lässt sich auch von Hand starten (Actions → Deploy → Run workflow). Für GitHub Actions (`.github/workflows/deploy.yml`, bei Push auf `main`) braucht das Repo die Secrets `CLOUDFLARE_API_TOKEN` (Vorlage „Edit Cloudflare Workers“) und `CLOUDFLARE_ACCOUNT_ID`; ohne sie wird der Deploy übersprungen.

Admin-Bereich (`/admin`): Das Passwort kommt aus dem GitHub-Secret `ADMIN_PASSWORD`, das der Deploy-Workflow als Worker-Secret setzt. Lokal steht es in `.dev.vars` (Vorlage `.dev.vars.example`). Ohne Secret ist der Admin-Bereich gesperrt.

Vor dem ersten Deploy festlegen: `ROOM_JURISDICTION` in `wrangler.jsonc` (Standard `eu`). Ein späterer Wechsel trennt bestehende Räume.

## Aufbau

```
src/shared/   Typen, Protokoll, Spiellogik (Karte, Bingo, Namen, Begriffe) – Browser und Worker
src/worker/   Hono-API, RoomDO (SQLite, WebSocket-Hibernation, Alarm) und HallDO (Raumliste, Rangliste, Admin)
src/client/   Preact-Frontend im Bingohallen-Design
test/         unit, worker, e2e
```
