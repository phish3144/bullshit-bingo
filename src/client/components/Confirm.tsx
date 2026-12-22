import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Dialog } from "./Dialog";

interface Props {
  open: boolean;
  title: string;
  children: ComponentChildren;
  confirmLabel: string;
  /** Resolves to an error message to show inside the dialog, or null when done (the dialog closes). */
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
  danger?: boolean;
  /** Type-to-confirm: the button stays disabled until this exact word is typed. */
  typeToConfirm?: string;
  testid?: string;
}

/** Confirmation dialog with busy state and an inline error (server text rendered as text). */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
  danger,
  typeToConfirm,
  testid,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (open) {
      setBusy(false);
      setError(null);
      setTyped("");
    }
  }, [open]);
  const blocked = typeToConfirm !== undefined && typed.trim() !== typeToConfirm;
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} title={title} testid={testid}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (blocked || busy) return;
          setBusy(true);
          setError(null);
          const err = await onConfirm();
          setBusy(false);
          if (err) setError(err);
          else onClose();
        }}
      >
        {children}
        {typeToConfirm !== undefined && (
          <div class="field">
            <label class="lbl" for="confirm-type">
              Zum Bestätigen <b class="mono">{typeToConfirm}</b> eintippen
            </label>
            <input
              id="confirm-type"
              class="inp"
              value={typed}
              autoComplete="off"
              spellcheck={false}
              data-testid="confirm-type"
              onInput={(e) => setTyped(e.currentTarget.value)}
            />
          </div>
        )}
        {error && (
          <p class="err" role="alert">
            {error}
          </p>
        )}
        <div class="dlg-actions">
          <button type="button" class="btn ghost sm" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="submit"
            class={`btn${danger ? " pink" : ""}`}
            disabled={busy || blocked}
            data-testid="confirm-ok"
          >
            {busy ? "Moment …" : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
