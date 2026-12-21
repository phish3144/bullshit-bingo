import { formatRoomCode } from "../../shared/roomcode";
import { Hero } from "../components/Sign";
import { linkHandler } from "../router";
import { CodeForm, Footer } from "./Home";

type Reason = "kicked" | "gone" | "version" | "badCode" | "notFound";

const TEXT: Record<Reason, { title: string; body: string }> = {
  kicked: {
    title: "Du wurdest entfernt 🚪",
    body: "Der Host hat dich aus dem Raum genommen. Kann passieren – Meetings sind hart.",
  },
  gone: {
    title: "Raum geschlossen 🔒",
    body: "Der Host hat den Raum geschlossen oder er ist abgelaufen (24 Stunden ohne Aktivität).",
  },
  version: {
    title: "Neue Version – bitte neu laden",
    body: "Die Bingohalle wurde gerade aktualisiert. Nach dem Neuladen geht es mit deiner Karte weiter.",
  },
  badCode: {
    title: "Ungültiger Raumcode",
    body: "Raumcodes haben 8 Zeichen, z. B. K7MQ-4XZP – ohne 0, O, 1, I und L.",
  },
  notFound: { title: "Seite nicht gefunden", body: "Hier gibt es kein Bingo. Versuch es mit einem Raumcode." },
};

export function EndScreen({ reason, code }: { reason: Reason; code?: string }) {
  const t = TEXT[reason];
  return (
    <main class="start">
      <Hero compact />
      <section class="box center" data-testid={`end-${reason}`}>
        <h2>{t.title}</h2>
        <p>{t.body}</p>
        {code && reason !== "version" && <p class="muted mono">{formatRoomCode(code)}</p>}
        {reason === "version" ? (
          <button type="button" class="btn pink" onClick={() => location.reload()}>
            Neu laden ↻
          </button>
        ) : (
          <>
            <div class="narrow">
              <CodeForm />
            </div>
            <p>
              <a class="btn pink" href="/neu" onClick={linkHandler("/neu")}>
                Neuen Raum eröffnen ›
              </a>{" "}
              <a class="btn ghost sm" href="/" onClick={linkHandler("/")}>
                Zur Startseite
              </a>
            </p>
          </>
        )}
      </section>
      <Footer />
    </main>
  );
}
