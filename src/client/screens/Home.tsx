import { useState } from "preact/hooks";
import { parseRoomCode, ROOM_CODE_LENGTH } from "../../shared/roomcode";
import { Hero } from "../components/Sign";
import { linkHandler, navigate, roomPath } from "../router";

/** Accepts "k7mq 4xzp", "K7MQ-4XZP" or a pasted link ".../r/K7MQ4XZP". */
export function extractCode(input: string): { code: string | null; error: string | null } {
  const raw = input.trim();
  if (!raw) return { code: null, error: "Bitte gib den Raumcode ein." };
  const fromLink = /\/r\/([^/?#\s]+)/.exec(raw)?.[1];
  const candidate = fromLink ?? raw;
  const code = parseRoomCode(candidate);
  if (code) return { code, error: null };
  const cleaned = candidate.toUpperCase().replace(/[\s-]/g, "");
  if (/[01OIL]/.test(cleaned)) return { code: null, error: "Codes enthalten kein 0, O, 1, I oder L – vertippt?" };
  if (cleaned.length !== ROOM_CODE_LENGTH)
    return {
      code: null,
      error: `Der Code hat ${ROOM_CODE_LENGTH} Zeichen, z. B. K7MQ-4XZP (du hast ${cleaned.length}).`,
    };
  return { code: null, error: "Nur Buchstaben und Ziffern, z. B. K7MQ-4XZP." };
}

export function CodeForm({ autoFocus = false }: { autoFocus?: boolean }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      class="code-form"
      onSubmit={(e) => {
        e.preventDefault();
        const { code, error: err } = extractCode(value);
        setError(err);
        if (code) navigate(roomPath(code));
      }}
    >
      <label class="lbl" for="code-input">
        Raumcode oder Link
      </label>
      <input
        id="code-input"
        class="inp code-inp"
        value={value}
        placeholder="K7MQ-4XZP"
        autoComplete="off"
        autoCapitalize="characters"
        spellcheck={false}
        autoFocus={autoFocus}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? "code-err" : undefined}
        data-testid="code-input"
        onInput={(e) => {
          setValue(e.currentTarget.value);
          if (error) setError(null);
        }}
      />
      {error && (
        <p class="err" id="code-err" role="alert">
          {error}
        </p>
      )}
      <button class="btn wide" type="submit" data-testid="join-code">
        Los geht's ›
      </button>
    </form>
  );
}

export function Footer() {
  return (
    <footer class="foot">
      Kein Login, keine Cookies. Räume und Spielstände werden 24 h nach der letzten Aktivität gelöscht.
    </footer>
  );
}

export function Home() {
  return (
    <main class="start">
      <Hero />
      <div class="grid2">
        <section class="box" aria-labelledby="h-join">
          <h2 id="h-join">
            <span class="n">1</span>Raum beitreten
          </h2>
          <CodeForm />
          <p class="note">Kein Login, kein Passwort – Code oder Link genügt.</p>
        </section>
        <section class="box" aria-labelledby="h-create">
          <h2 id="h-create">
            <span class="n">2</span>Neuen Raum eröffnen
          </h2>
          <p class="note lead">
            Du bist Gastgeber*in: Begriffe auswählen, eigene ergänzen, Link in den Meeting-Chat – fertig.
          </p>
          <a class="btn pink wide" href="/neu" onClick={linkHandler("/neu")} data-testid="create-room">
            Raum erstellen ›
          </a>
          <ul class="how">
            <li>🎟️ Jede Person bekommt eine eigene Karte</li>
            <li>🔴 Floskel gefallen? Feld stempeln!</li>
            <li>🎉 Reihe, Spalte oder Diagonale = BINGO</li>
          </ul>
        </section>
      </div>
      <Footer />
    </main>
  );
}
