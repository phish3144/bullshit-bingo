import { useId } from "preact/hooks";
import { generateName } from "../../shared/namegen";
import { NAME_MAX_LENGTH, validateName } from "../../shared/names";

interface Props {
  value: string;
  onInput: (v: string) => void;
  onDice?: (emoji: string) => void;
  error?: string | null;
  label?: string;
  autoFocus?: boolean;
}

export const NAME_MAX = NAME_MAX_LENGTH;

export function NameField({ value, onInput, onDice, error, label = "Dein Spielername", autoFocus }: Props) {
  const id = useId();
  return (
    <div class="field">
      <label class="lbl" for={id}>
        {label}
      </label>
      <div class="row name-row">
        <input
          id={id}
          class="inp"
          value={value}
          maxLength={NAME_MAX}
          autoComplete="nickname"
          autoFocus={autoFocus}
          spellcheck={false}
          placeholder="Wie sollen wir dich nennen?"
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? `${id}-err` : undefined}
          data-testid="name-input"
          onInput={(e) => onInput(e.currentTarget.value)}
        />
        <button
          type="button"
          class="btn cyan"
          data-testid="dice"
          onClick={() => {
            const g = generateName();
            onInput(g.name);
            onDice?.(g.emoji);
          }}
        >
          🎲 <span class="hide-xs">Zufallsname</span>
          <span class="sr">Zufallsnamen würfeln</span>
        </button>
      </div>
      {error && (
        <p class="err" id={`${id}-err`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Same rules as the server (src/shared/names.ts); returns a German message or null. */
export function nameError(raw: string): string | null {
  const check = validateName(raw);
  return check.ok ? null : check.message;
}

export function cleanName(raw: string): string {
  const check = validateName(raw);
  return check.ok ? check.name : raw.trim();
}
