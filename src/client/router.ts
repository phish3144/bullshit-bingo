// Tiny history-API router: "/", "/neu", "/rangliste", "/admin", "/r/:code". The worker serves index.html for unknown paths (SPA mode).
import { signal } from "@preact/signals";
import { parseRoomCode } from "../shared/roomcode";

export type Route =
  | { name: "home" }
  | { name: "create" }
  | { name: "leaderboard" }
  | { name: "admin" }
  | { name: "room"; code: string }
  | { name: "badCode"; raw: string }
  | { name: "notFound" };

export function parseRoute(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { name: "home" };
  if (path === "/neu") return { name: "create" };
  if (path === "/rangliste") return { name: "leaderboard" };
  if (path === "/admin") return { name: "admin" };
  const m = /^\/r\/([^/]+)$/.exec(path);
  if (m) {
    const raw = decodeURIComponent(m[1]!);
    const code = parseRoomCode(raw);
    return code ? { name: "room", code } : { name: "badCode", raw };
  }
  return { name: "notFound" };
}

export const route = signal<Route>(parseRoute(location.pathname));
/** Bumped on every programmatic navigation so re-entering the same room remounts it. */
export const navCount = signal(0);

/** In dev we keep the query string so `?mock` survives navigation. */
function keepSearch(): string {
  return import.meta.env.DEV ? location.search : "";
}

export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const url = path + keepSearch();
  if (opts.replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  route.value = parseRoute(path);
  navCount.value++;
  window.scrollTo(0, 0);
}

export function roomPath(code: string): string {
  return `/r/${code}`;
}

export function roomUrl(code: string): string {
  return `${location.origin}${roomPath(code)}`;
}

window.addEventListener("popstate", () => {
  route.value = parseRoute(location.pathname);
});

// Canonicalise /r/k7mq-4xzp → /r/K7MQ4XZP without adding a history entry.
{
  const r = route.value;
  if (r.name === "room" && location.pathname !== roomPath(r.code)) {
    history.replaceState(null, "", roomPath(r.code) + location.search + location.hash);
  }
}

/** onClick handler for internal <a href> links. */
export function linkHandler(path: string) {
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(path);
  };
}
