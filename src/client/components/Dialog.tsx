import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef } from "preact/hooks";

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ComponentChildren;
  testid?: string;
  wide?: boolean;
}

/** Native <dialog> (focus trap, Esc, backdrop) styled like the Bingohalle boxes. */
export function Dialog({ open, onClose, title, children, testid, wide }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click only; Escape is handled natively by <dialog>
    <dialog
      ref={ref}
      class={`dlg${wide ? " wide" : ""}`}
      aria-labelledby={id}
      data-testid={testid}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open && (
        <div class="dlg-in">
          <div class="dlg-h">
            <h2 id={id}>{title}</h2>
            <button type="button" class="x" aria-label="Schließen" onClick={onClose}>
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
