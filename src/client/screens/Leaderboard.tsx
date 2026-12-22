// Persistent leaderboard across all rooms (docs/PLAN.md §17): LED scoreboard look.
import { LEADERBOARD_POINTS, type LeaderboardEntry } from "../../shared/api";
import { nameKey } from "../../shared/names";
import { Hero } from "../components/Sign";
import { ago } from "../lib/format";
import { linkHandler, navCount } from "../router";
import { leaderboard, loadLeaderboard, useVisiblePoll } from "../state/hall";
import { loadLastIdentity } from "../storage";
import { Footer } from "./Home";

/** "1. Platz 3 Punkte, 2. Platz 2, 3. Platz 1 · zählt ab 2 Spielern in der Runde" */
export function pointsHint(minPlayers: number): string {
  const places = LEADERBOARD_POINTS.map((p, i) => `${i + 1}. Platz ${p}${i === 0 ? " Punkte" : ""}`).join(", ");
  const min = minPlayers <= 1 ? "zählt in jeder Runde" : `zählt ab ${minPlayers} Spielern in der Runde`;
  return `${places} · ${min}`;
}

function Row({ e, rank, me, now }: { e: LeaderboardEntry; rank: number; me: boolean; now: number }) {
  return (
    <tr class={`${me ? "me " : ""}${rank <= 3 ? `pod pod${rank}` : ""}`} data-testid="lb-row" data-key={e.key}>
      <td class="rk">
        <span>{rank}</span>
      </td>
      <th scope="row" class="nm">
        <span class="lb-name" data-testid="lb-name">
          {e.name}
        </span>
        {me && <span class="you"> (du)</span>}
        <span class="lb-sub">{ago(e.lastAt, now)}</span>
      </th>
      <td class="pts" data-testid="lb-points">
        {e.points}
      </td>
      <td class="md">{e.wins}</td>
      <td class="md">{e.seconds}</td>
      <td class="md">{e.thirds}</td>
      <td class="bg">{e.bingos}</td>
    </tr>
  );
}

export function LeaderboardScreen() {
  useVisiblePoll(loadLeaderboard, 15000);
  const s = leaderboard.value;
  const data = s.data;
  const last = loadLastIdentity();
  const myKey = last ? nameKey(last.name) : null;
  const now = Date.now();
  const back = (e: MouseEvent) => {
    // came here from inside the app (e.g. the room menu) → go back there
    if (navCount.value > 0 && history.length > 1) {
      e.preventDefault();
      history.back();
    } else linkHandler("/")(e);
  };
  return (
    <main class="start lb-page">
      <Hero compact />
      <section class="board lb" aria-labelledby="h-lb" data-testid="leaderboard">
        <div class="board-h">
          <h2 id="h-lb">
            <span aria-hidden="true">🏆 </span>Rangliste
          </h2>
          <span class="r">{data ? `${data.entries.length} Namen · alle Räume` : ""}</span>
        </div>
        {!data ? (
          s.kind === "error" ? (
            <div class="empty" role="alert">
              <p class="err">{s.message}</p>
              <button type="button" class="btn ghost sm" onClick={() => void loadLeaderboard()}>
                Nochmal versuchen
              </button>
            </div>
          ) : (
            <p class="empty" aria-busy="true">
              Lade Rangliste <span class="dots" aria-hidden="true" />
            </p>
          )
        ) : data.entries.length === 0 ? (
          <p class="empty lb-empty" data-testid="lb-empty">
            Noch keine Punkte vergeben. Das erste BINGO in einer Runde mit mindestens {data.minPlayers} Leuten holt sich
            Platz 1 der Halle!
          </p>
        ) : (
          <div class="lb-scroll">
            <table class="lb-table">
              <caption class="sr">Rangliste aller Räume, sortiert nach Punkten</caption>
              <thead>
                <tr>
                  <th scope="col" class="rk">
                    <span aria-hidden="true">#</span>
                    <span class="sr">Platz</span>
                  </th>
                  <th scope="col" class="nm">
                    Name
                  </th>
                  <th scope="col" class="pts">
                    <span aria-hidden="true">Pkt</span>
                    <span class="sr">Punkte</span>
                  </th>
                  <th scope="col" class="md" title="1. Plätze">
                    <span aria-hidden="true">🥇</span>
                    <span class="sr">1. Plätze</span>
                  </th>
                  <th scope="col" class="md" title="2. Plätze">
                    <span aria-hidden="true">🥈</span>
                    <span class="sr">2. Plätze</span>
                  </th>
                  <th scope="col" class="md" title="3. Plätze">
                    <span aria-hidden="true">🥉</span>
                    <span class="sr">3. Plätze</span>
                  </th>
                  <th scope="col" class="bg" title="Alle Bingos">
                    Bingos
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.entries.map((e, i) => (
                  <Row key={e.key} e={e} rank={i + 1} me={e.key === myKey} now={now} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p class="note center lb-hint" data-testid="lb-hint">
        {pointsHint(data?.minPlayers ?? 2)}
      </p>
      <div class="create-actions">
        <a class="btn ghost sm" href="/" onClick={back}>
          ‹ Zurück
        </a>
        <a class="btn pink" href="/neu" onClick={linkHandler("/neu")}>
          Raum erstellen ›
        </a>
      </div>
      <Footer />
    </main>
  );
}
