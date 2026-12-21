// Term editor helpers. Validation and dedupe keys come from src/shared/terms.ts so the
// client applies exactly the server's rules (docs/PLAN.md §7).
import type { CardSize } from "../../shared/model";

export {
  MAX_CUSTOM_TERMS,
  RECOMMENDED_POOL,
  TERM_MAX_LENGTH as TERM_MAX,
  TERM_MIN_LENGTH as TERM_MIN,
  termKey,
  validateTerm,
} from "../../shared/terms";

/** Number of cells that need a term. */
export function cellsNeeded(size: CardSize, freeCenter: boolean): number {
  return size * size - (freeCenter && size % 2 === 1 ? 1 : 0);
}
