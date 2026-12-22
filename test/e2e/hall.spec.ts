// End-to-end for the "Halle" (docs/PLAN.md §17): public room list with one-click join, and the admin area.
// Runs against the real dev server; the admin password comes from .dev.vars ("dev-admin", CI writes the same).
import { expect, test } from "@playwright/test";
import { createRoom, joinViaLink, newPlayer, runId } from "./helpers";

test("Raumliste: neuer Raum erscheint bei anderen, Beitritt mit einem Klick", async ({ browser }) => {
  const run = runId();
  const guestName = `Gast ${run}`;
  const host = await newPlayer(browser);
  const guest = await newPlayer(browser, { lastIdentity: { name: guestName, color: "c04", emoji: "🦊" } });

  await guest.goto("/");
  await expect(guest.getByTestId("join-as")).toContainText(guestName);

  const title = `E2E Raumliste ${run}`;
  const { code } = await createRoom(host, `Host ${run}`, title);

  // The guest's start page refreshes every 5 s and shows the new room.
  const row = guest.getByTestId(`room-row-${code}`);
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText(title);
  await expect(row).toContainText(`Host ${run}`);
  await expect(row).toContainText("Lobby");

  // One click: no join form, straight into the lobby with the remembered name.
  await row.getByTestId("room-join").click();
  await expect(guest.getByTestId("lobby")).toBeVisible();
  await expect(guest).toHaveURL(new RegExp(`/r/${code}$`));
  await expect(guest.getByTestId("join-screen")).toHaveCount(0);
  for (const page of [host, guest]) await expect(page.getByTestId("player-row")).toHaveCount(2);
  await expect(host.getByTestId("player-row").filter({ hasText: guestName })).toBeVisible();

  // Back on the start page the room is marked as "du bist drin" and the button just goes back in.
  await guest.goto("/");
  const again = guest.getByTestId(`room-row-${code}`);
  await expect(again).toContainText("du bist drin", { timeout: 15_000 });
  await again.getByTestId("room-join").click();
  await expect(guest.getByTestId("lobby")).toBeVisible();
  await expect(host.getByTestId("player-row")).toHaveCount(2);
});

test("Admin: Begriff anlegen und beim Erstellen sehen, Spieler entfernen, Raum schließen", async ({ browser }) => {
  const run = runId();
  const admin = await newPlayer(browser);

  // Wrong password → inline error; right password → admin area.
  await admin.goto("/admin");
  await admin.getByTestId("admin-password").fill("falsch");
  await admin.getByTestId("admin-submit").click();
  await expect(admin.getByTestId("admin-login-error")).toContainText("Falsches Passwort");
  await admin.getByTestId("admin-password").fill("dev-admin");
  await admin.getByTestId("admin-submit").click();
  await expect(admin.getByTestId("admin-tab-raeume")).toHaveAttribute("aria-selected", "true");

  // Add a term to the global list.
  const term = `E2E Begriff ${run}`;
  await admin.getByTestId("admin-tab-begriffe").click();
  await admin.getByTestId("admin-new-term").fill(term);
  await admin.getByTestId("admin-new-term-category").selectOption("time");
  await admin.getByTestId("admin-add-term").click();
  const termRow = admin.getByTestId("admin-term").filter({ hasText: term });
  await expect(termRow).toBeVisible();
  await expect(termRow.getByTestId("term-switch")).toHaveAttribute("aria-checked", "true");

  try {
    // A host in another browser sees the new term on the create screen and opens a room.
    const host = await newPlayer(browser);
    // (the worker memoises /api/config per isolate for a few seconds, so allow a reload or two)
    await expect(async () => {
      await host.goto("/neu");
      await expect(host.getByRole("button", { name: term })).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 25_000 });
    await host.getByTestId("name-input").fill(`Host ${run}`);
    await host.getByTestId("create-submit").click();
    await expect(host.getByTestId("lobby")).toBeVisible();
    const link = await host.getByTestId("share-link").inputValue();
    const code = link.slice(-8);
    const guest = await newPlayer(browser);
    await joinViaLink(guest, link, `Gast ${run}`);
    const third = await newPlayer(browser);
    await joinViaLink(third, link, `Dritte ${run}`);

    // Admin opens the room, sees three players and removes one.
    await admin.getByTestId("admin-tab-raeume").click();
    await admin.getByTestId(`admin-room-${code}`).click();
    const players = admin.getByTestId("admin-player");
    await expect(players).toHaveCount(3);
    await players
      .filter({ hasText: `Dritte ${run}` })
      .getByRole("button", { name: /Entfernen/ })
      .click();
    await admin.getByTestId("dialog-admin-kick").getByTestId("confirm-ok").click();
    await expect(third.getByTestId("end-kicked")).toBeVisible();
    await expect(players).toHaveCount(2);

    // Closing the room sends everyone still inside to the end screen.
    await admin.getByTestId("admin-close-room").click();
    await admin.getByTestId("dialog-admin-close").getByTestId("confirm-ok").click();
    for (const page of [host, guest]) await expect(page.getByTestId("end-gone")).toBeVisible();
    await expect(admin.getByTestId(`admin-room-${code}`)).toHaveCount(0, { timeout: 15_000 });
  } finally {
    // Clean up: the global term list persists across runs.
    await admin.getByTestId("admin-tab-begriffe").click();
    const row = admin.getByTestId("admin-term").filter({ hasText: term });
    await row.getByRole("button", { name: /löschen$/ }).click();
    await admin.getByTestId("dialog-delete-term").getByTestId("confirm-ok").click();
    await expect(row).toHaveCount(0);
  }

  // An invalid token ends the session: back to the login form with a notice.
  await admin.evaluate(() =>
    sessionStorage.setItem("bsb:v1:admin", JSON.stringify({ token: "kaputt", expiresAt: Date.now() + 60_000 })),
  );
  await admin.goto("/");
  await admin.goto("/admin#begriffe");
  await expect(admin.getByTestId("admin-notice")).toContainText("Sitzung abgelaufen");
  await expect(admin.getByTestId("admin-login")).toBeVisible();
});
