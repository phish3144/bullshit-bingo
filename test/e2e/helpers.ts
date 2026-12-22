import { type Browser, expect, type Page } from "@playwright/test";

/** Short random suffix: the leaderboard and the global term list persist across runs in the local state. */
export function runId(): string {
  return Math.random().toString(36).slice(2, 7);
}

export interface PlayerOptions {
  /** Pre-set "last used name" (localStorage) so one-click join works without a form. */
  lastIdentity?: { name: string; color?: string; emoji?: string | null };
}

export async function newPlayer(browser: Browser, opts: PlayerOptions = {}): Promise<Page> {
  const context = await browser.newContext({ locale: "de-DE" });
  if (opts.lastIdentity) {
    await context.addInitScript((last) => {
      if (!localStorage.getItem("bsb:v1:last-identity"))
        localStorage.setItem("bsb:v1:last-identity", JSON.stringify(last));
    }, opts.lastIdentity);
  }
  const page = await context.newPage();
  page.on("pageerror", (e) => {
    throw e;
  });
  return page;
}

/** Term ids of the visible card, row-major; the free field is "FREE". */
export async function cardIds(page: Page): Promise<string[]> {
  const cells = page.getByTestId("card").locator("[data-testid^='cell-']");
  await expect(cells.first()).toBeVisible();
  return cells.evaluateAll((els) => els.map((el) => el.getAttribute("data-term-id") ?? "FREE"));
}

/** Creates a room from the start page; returns its share link and canonical code. */
export async function createRoom(
  page: Page,
  hostName: string,
  title?: string,
): Promise<{ link: string; code: string }> {
  await page.goto("/");
  await page.getByTestId("create-room").click();
  await page.getByTestId("name-input").fill(hostName);
  if (title) await page.getByTestId("title-input").fill(title);
  await page.getByTestId("create-submit").click();
  await expect(page.getByTestId("lobby")).toBeVisible();
  const link = await page.getByTestId("share-link").inputValue();
  expect(link).toMatch(/\/r\/[2-9A-HJKMNP-Z]{8}$/);
  return { link, code: link.slice(-8) };
}

export async function joinViaLink(page: Page, link: string, name: string): Promise<void> {
  await page.goto(link);
  await expect(page.getByTestId("join-screen")).toBeVisible();
  await page.getByTestId("name-input").fill(name);
  await page.getByTestId("join-submit").click();
  await expect(page.getByTestId("lobby")).toBeVisible();
}
