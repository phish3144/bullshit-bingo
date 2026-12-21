// Device-level display preferences: Pssst-Modus (Tarnmodus, docs/PLAN.md §4.5) and reduced motion.
import { effect, signal } from "@preact/signals";
import { loadQuiet, saveQuiet } from "./storage";

export const quiet = signal(loadQuiet());

const motionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
export const reducedMotion = signal(motionQuery?.matches ?? false);
motionQuery?.addEventListener("change", (e) => {
  reducedMotion.value = e.matches;
});

/** Loud effects (shake, falling balls, confetti) only without Pssst and without reduced motion. */
export function loudEffects(): boolean {
  return !quiet.value && !reducedMotion.value;
}

effect(() => {
  document.documentElement.classList.toggle("quiet", quiet.value);
  saveQuiet(quiet.value);
});

export function toggleQuiet(): boolean {
  quiet.value = !quiet.value;
  return quiet.value;
}
