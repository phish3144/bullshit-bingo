// Random funny names: "Adjektiv + Tier" with correct German strong declension. See docs/PLAN.md §6.2.
import { type Genus, NAME_ADJECTIVE_STEMS, NAME_ANIMALS } from "./data/names.de";

const ENDING: Record<Genus, string> = { m: "er", f: "e", n: "es" };
export const MAX_GENERATED_NAME_LENGTH = 28;

export interface GeneratedName {
  name: string;
  emoji: string;
}

/** `rand` returns a float in [0, 1); injectable for tests. Prefers alliterations in ~70 % of cases. */
export function generateName(rand: () => number = Math.random): GeneratedName {
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rand() * a.length)] as T;
  for (let attempt = 0; attempt < 50; attempt++) {
    const animal = pick(NAME_ANIMALS);
    let pool = NAME_ADJECTIVE_STEMS;
    if (rand() < 0.7) {
      const first = animal.name[0]!.toLowerCase();
      const alliterating = NAME_ADJECTIVE_STEMS.filter((a) => a[0] === first);
      if (alliterating.length > 0) pool = alliterating;
    }
    const stem = pick(pool);
    const name = `${stem[0]!.toUpperCase()}${stem.slice(1)}${ENDING[animal.genus]} ${animal.name}`;
    if (name.length <= MAX_GENERATED_NAME_LENGTH) return { name, emoji: animal.emoji };
  }
  return { name: "Proaktiver Pinguin", emoji: "🐧" };
}
