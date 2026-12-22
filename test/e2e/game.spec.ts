// End-to-end: three browsers play one round against the real dev server (Vite + Worker + RoomDO).
// docs/PLAN.md §11.3: host creates → Anna and Ben join via link → all see 3 players → host starts →
// Anna completes a line → all three see "BINGO … Platz 1" → Ben reloads and keeps his card →
// host starts a new round → cards change. §17: Anna's bingo lands on the leaderboard with 3 points.
import { expect, test } from "@playwright/test";
import { cardIds, createRoom, joinViaLink, newPlayer, runId } from "./helpers";

test("drei Spieler: beitreten, BINGO für alle, Reload behält Karte, neue Runde mischt neu", async ({ browser }) => {
  // Names are unique per run: the leaderboard persists across runs in the local state.
  const run = runId();
  const annaName = `Anna ${run}`;
  const host = await newPlayer(browser);
  const anna = await newPlayer(browser);
  const ben = await newPlayer(browser);
  const all = [host, anna, ben];

  // Host creates a room with the default terms (5×5, free centre).
  const { link } = await createRoom(host, `Hilde ${run}`);

  // Anna and Ben open the link and join.
  await joinViaLink(anna, link, annaName);
  await joinViaLink(ben, link, `Ben ${run}`);

  // Everyone sees three players; guests wait for the host.
  for (const page of all) await expect(page.getByTestId("player-row")).toHaveCount(3);
  await expect(anna.getByTestId("waiting-for-host")).toBeVisible();
  await expect(ben.getByTestId("waiting-for-host")).toBeVisible();

  // Host starts round 1 → everyone gets a card.
  await host.getByTestId("start-round").click();
  for (const page of all) {
    await expect(page.getByTestId("card")).toBeVisible();
    await expect(page.getByTestId("round-badge")).toHaveText("Runde 1");
  }

  // Anna marks her first row (5×5 with free centre: row 0 has five terms) → BINGO.
  for (let i = 0; i < 5; i++) {
    const cell = anna.getByTestId(`cell-${i}`);
    await cell.click();
    await expect(cell).toHaveAttribute("data-marked", "true");
  }

  // All three see the BINGO announcement with "Platz 1".
  await Promise.all(all.map((page) => expect(page.getByTestId("bingo-announcement")).toContainText("Platz 1")));
  await expect(anna.getByTestId("my-place")).toContainText("1.");
  // The winning line stays highlighted and locked on Anna's card.
  await expect(anna.getByTestId("cell-0")).toHaveClass(/\bw\b/);

  // Ben reloads and keeps exactly the same card.
  const benBefore = await cardIds(ben);
  await ben.reload();
  await expect(ben.getByTestId("game")).toBeVisible();
  expect(await cardIds(ben)).toEqual(benBefore);
  // …and still sees Anna's placement on the scoreboard.
  await expect(ben.getByTestId("board")).toContainText("Platz 1");

  // Host starts a new round → round 2, new cards for everyone.
  const before = await Promise.all(all.map(cardIds));
  await host.getByTestId("new-round").click();
  await host.getByTestId("confirm-new-round").click();
  for (const [k, page] of all.entries()) {
    await expect(page.getByTestId("round-badge")).toHaveText("Runde 2");
    await expect.poll(() => cardIds(page)).not.toEqual(before[k]);
    await expect(page.getByTestId("cell-0")).toHaveAttribute("data-marked", "false");
  }

  // The leaderboard (all rooms, persistent) shows Anna with 3 points for her 1st place, marked as "du".
  const board = await anna.context().newPage();
  await expect(async () => {
    await board.goto("/rangliste");
    const row = board.getByTestId("lb-row").filter({ hasText: annaName });
    await expect(row.getByTestId("lb-points")).toHaveText("3", { timeout: 2_000 });
    await expect(row).toContainText("(du)");
  }).toPass({ timeout: 20_000 });
});
