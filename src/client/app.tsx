import type { ComponentChildren } from "preact";
import { useEffect } from "preact/hooks";
import { LiveRegions, Toasts } from "./components/Toasts";
import { toggleQuiet } from "./prefs";
import { navCount, route } from "./router";
import { Admin } from "./screens/Admin";
import { Create } from "./screens/Create";
import { EndScreen } from "./screens/End";
import { Home } from "./screens/Home";
import { LeaderboardScreen } from "./screens/Leaderboard";
import { RoomRoute } from "./screens/Room";
import { toast } from "./state/ui";

function isTyping(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  );
}

export function App() {
  // `T` toggles the Pssst-Modus (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "t" && e.key !== "T") return;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const on = toggleQuiet();
      toast(on ? "🤫 Pssst-Modus an" : "📣 Pssst-Modus aus");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const r = route.value;
  useEffect(() => {
    if (r.name === "leaderboard") document.title = "Rangliste · Bullshit-Bingo";
    else if (r.name === "admin") document.title = "Admin · Bullshit-Bingo";
    else if (r.name !== "room") document.title = "Bullshit-Bingo";
  }, [r]);
  let screen: ComponentChildren;
  switch (r.name) {
    case "home":
      screen = <Home />;
      break;
    case "create":
      screen = <Create />;
      break;
    case "leaderboard":
      screen = <LeaderboardScreen />;
      break;
    case "admin":
      screen = <Admin />;
      break;
    case "room":
      screen = <RoomRoute key={`${r.code}:${navCount.value}`} code={r.code} />;
      break;
    case "badCode":
      screen = <EndScreen reason="badCode" />;
      break;
    default:
      screen = <EndScreen reason="notFound" />;
  }
  return (
    <>
      {screen}
      <Toasts />
      <LiveRegions />
    </>
  );
}
