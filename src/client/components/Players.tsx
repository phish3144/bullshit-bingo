import type { Line, PlayerSummary, Winner } from "../../shared/model";
import { medal } from "../lib/format";
import { hasBit, lineCells } from "../lib/lines";
import type { RoomStore } from "../state/room-store";
import { Ball } from "./Ball";

export function MiniGrid({ grid, size, free, line }: { grid: number; size: number; free: number; line: Line | null }) {
  const win = new Set(line ? lineCells(line, size) : []);
  const cells = [];
  for (let i = 0; i < size * size; i++) {
    const cls = win.has(i) ? "w" : i === free ? "f" : hasBit(grid, i) ? "m" : "";
    cells.push(<i key={i} class={cls} />);
  }
  return (
    <span class="mini" style={{ "--n": String(size) }} aria-hidden="true">
      {cells}
    </span>
  );
}

export function sortPlayers(players: PlayerSummary[]): PlayerSummary[] {
  return [...players].sort((a, b) => {
    const pa = a.progress?.place ?? 999;
    const pb = b.progress?.place ?? 999;
    if (pa !== pb) return pa - pb;
    const ta = a.progress?.toBingo ?? 99;
    const tb = b.progress?.toBingo ?? 99;
    if (ta !== tb) return ta - tb;
    const ma = a.progress?.marked ?? 0;
    const mb = b.progress?.marked ?? 0;
    if (ma !== mb) return mb - ma;
    return a.name.localeCompare(b.name, "de");
  });
}

function subline(p: PlayerSummary): string {
  const pr = p.progress;
  if (!pr) return p.online ? "ist bereit" : "gerade offline";
  if (pr.place) return `Platz ${pr.place} · spielt weiter`;
  if (pr.toBingo === 1) return "Noch 1 bis Bingo!";
  return `${pr.marked}/${pr.cells} markiert`;
}

function Stat({ p }: { p: PlayerSummary }) {
  const pr = p.progress;
  if (!pr) return <span class="stat" />;
  if (pr.place) {
    return (
      <span class="stat win">
        <span class="k">BINGO</span>
        <span class="v">
          <span aria-hidden="true">{medal(pr.place)}</span> {pr.place}.
        </span>
      </span>
    );
  }
  return (
    <span class={`stat${pr.toBingo === 1 ? " near" : ""}`}>
      <span class="k">NOCH</span>
      <span class="v">{pr.toBingo}</span>
    </span>
  );
}

function winnerLine(winners: Winner[], id: string): Line | null {
  return winners.find((w) => w.playerId === id)?.line ?? null;
}

/** "Anzeigetafel": all players with progress, heat-map and placement. */
export function Board({ store }: { store: RoomStore }) {
  const players = sortPlayers(store.players.value);
  const myId = store.myId.value;
  const size = store.cardSize.value;
  const free = store.freeCell.value;
  const winners = store.winners.value;
  const online = players.filter((p) => p.online).length;
  return (
    <section class="board" aria-labelledby="board-h" id="board" data-testid="board">
      <div class="board-h">
        <h2 id="board-h">Anzeigetafel</h2>
        <span class="r" data-testid="player-count">
          {players.length} in der Halle{online < players.length ? ` · ${online} online` : ""}
        </span>
      </div>
      <ol class="players">
        {players.map((p) => {
          const me = p.id === myId;
          const pr = p.progress;
          const label = `${p.name}${me ? " (du)" : ""}${p.isHost ? ", Host" : ""}, ${p.online ? "online" : "offline"}, ${subline(p)}`;
          return (
            <li
              key={p.id}
              class={`pl${me ? " me" : ""}${pr?.place ? " won" : ""}${p.online ? "" : " off"}`}
              data-testid="player-row"
              data-player-id={p.id}
              aria-label={label}
            >
              <Ball name={p.name} color={p.color} emoji={p.emoji} online={p.online} />
              <span class="who">
                <span class="nm">
                  {p.name}
                  {me && <span class="you"> (du)</span>}
                  {p.isHost && (
                    <span class="crown" title="Host">
                      {" "}
                      👑
                    </span>
                  )}
                </span>
                <span class="sub">{subline(p)}</span>
              </span>
              <Stat p={p} />
              {pr ? <MiniGrid grid={pr.grid} size={size} free={free} line={winnerLine(winners, p.id)} /> : <span />}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Mobile: horizontal strip of players above the card. */
export function Strip({ store }: { store: RoomStore }) {
  const players = sortPlayers(store.players.value);
  const myId = store.myId.value;
  return (
    <nav class="strip" aria-label="Mitspieler im Überblick">
      {players.map((p) => {
        const pr = p.progress;
        const near = pr && !pr.place && pr.toBingo === 1;
        return (
          <a key={p.id} href="#board" class={`${pr?.place ? "won" : near ? "near" : ""}${p.online ? "" : " off"}`}>
            <Ball name={p.name} color={p.color} emoji={p.emoji} size="sm" />
            <span class="snm">{p.id === myId ? "Du" : p.name}</span>
            <b>{pr?.place ? medal(pr.place) : near ? "1!" : (pr?.toBingo ?? "–")}</b>
          </a>
        );
      })}
    </nav>
  );
}
