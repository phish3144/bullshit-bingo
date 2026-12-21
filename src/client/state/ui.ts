// App-wide transient UI: toasts/banners and the aria-live announcer.
import { signal } from "@preact/signals";

export type ToastTone = "info" | "error" | "bingo" | "success";

export interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

export const toasts = signal<Toast[]>([]);
let nextId = 1;

export function toast(text: string, tone: ToastTone = "info", ms = 3200): void {
  const id = nextId++;
  // newest last, keep at most 3 visible
  toasts.value = [...toasts.value.filter((t) => t.text !== text), { id, text, tone }].slice(-3);
  setTimeout(() => dismissToast(id), ms);
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((t) => t.id !== id);
}

/** Text for the polite/assertive live regions (screen readers). */
export const politeMessage = signal("");
export const assertiveMessage = signal("");

export function announce(text: string, assertive = false): void {
  const target = assertive ? assertiveMessage : politeMessage;
  // re-announce identical text: clear first, set on next frame
  target.value = "";
  requestAnimationFrame(() => {
    target.value = text;
  });
}
