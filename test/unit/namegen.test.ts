import { describe, expect, it } from "vitest";
import { AVATAR_EMOJIS } from "../../src/shared/data/avatars";
import { NAME_ADJECTIVE_STEMS, NAME_ANIMALS } from "../../src/shared/data/names.de";
import { generateName, MAX_GENERATED_NAME_LENGTH } from "../../src/shared/namegen";
import { validateName } from "../../src/shared/names";

const ENDING = { m: "er", f: "e", n: "es" } as const;
const cap = (s: string) => s[0]?.toUpperCase() + s.slice(1);

/** rand() that first returns `script`, then a value that picks the first (short) combination. */
const scripted = (script: number[]) => {
  let i = 0;
  return () => (i < script.length ? (script[i++] as number) : 0.0001);
};

describe("generateName", () => {
  it("declines every adjective correctly for every animal (all combinations)", () => {
    let produced = 0;
    for (const [ai, animal] of NAME_ANIMALS.entries()) {
      for (const [si, stem] of NAME_ADJECTIVE_STEMS.entries()) {
        const expected = `${cap(stem)}${ENDING[animal.genus]} ${animal.name}`;
        // animal index, no alliteration (≥ 0.7), stem index
        const g = generateName(
          scripted([(ai + 0.5) / NAME_ANIMALS.length, 0.99, (si + 0.5) / NAME_ADJECTIVE_STEMS.length]),
        );
        if (expected.length <= MAX_GENERATED_NAME_LENGTH) {
          expect(g).toEqual({ name: expected, emoji: animal.emoji });
          produced++;
        } else {
          expect(g.name).not.toBe(expected); // filtered, generator rolled again
          expect(g.name.length).toBeLessThanOrEqual(MAX_GENERATED_NAME_LENGTH);
        }
      }
    }
    expect(produced).toBeGreaterThan(900);
  });

  it("filters combinations over 28 characters, e.g. „Crossfunktionaler Tintenfisch“", () => {
    expect("Crossfunktionaler Tintenfisch".length).toBe(29);
    const ai = NAME_ANIMALS.findIndex((a) => a.name === "Tintenfisch");
    const si = NAME_ADJECTIVE_STEMS.indexOf("crossfunktional");
    const g = generateName(
      scripted([(ai + 0.5) / NAME_ANIMALS.length, 0.99, (si + 0.5) / NAME_ADJECTIVE_STEMS.length]),
    );
    expect(g.name).not.toBe("Crossfunktionaler Tintenfisch");
  });

  it("random names: correct ending, ≤ 28 chars, matching emoji from the avatar list, valid for the server", () => {
    for (let i = 0; i < 3000; i++) {
      const g = generateName();
      expect(g.name.length).toBeLessThanOrEqual(MAX_GENERATED_NAME_LENGTH);
      const [adj, ...rest] = g.name.split(" ");
      const animal = NAME_ANIMALS.find((a) => a.name === rest.join(" "));
      expect(animal, g.name).toBeDefined();
      if (!animal) continue;
      expect(adj?.endsWith(ENDING[animal.genus]), g.name).toBe(true);
      expect(NAME_ADJECTIVE_STEMS.map((s) => `${cap(s)}${ENDING[animal.genus]}`)).toContain(adj);
      expect(g.emoji).toBe(animal.emoji);
      expect(AVATAR_EMOJIS).toContain(g.emoji);
      expect(validateName(g.name).ok).toBe(true);
    }
  });

  it("prefers alliterations", () => {
    let same = 0;
    const runs = 4000;
    for (let i = 0; i < runs; i++) {
      const g = generateName();
      const [a, b] = g.name.split(" ");
      if (a?.[0] === b?.[0]) same++;
    }
    expect(same / runs).toBeGreaterThan(0.5);
  });

  it("every animal emoji is in the avatar list", () => {
    for (const a of NAME_ANIMALS) expect(AVATAR_EMOJIS).toContain(a.emoji);
  });
});
