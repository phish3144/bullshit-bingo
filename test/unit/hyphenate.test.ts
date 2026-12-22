import { describe, expect, it } from "vitest";
import { hyphenate, stripSoftHyphens } from "../../src/client/lib/hyphenate";

const show = (s: string) => hyphenate(s).replace(/\u00AD/g, "-");

describe("hyphenate", () => {
  it("splits German compounds between syllables", () => {
    expect(show("Bildschirm")).toBe("Bild-schirm");
    expect(show("Benachrichtigungston")).toBe("Be-nach-rich-ti-gungs-ton");
  });

  it("uses the exception list for loanwords and keeps the original casing", () => {
    expect(show("Ownership")).toBe("Owner-ship");
    expect(show("Workshop")).toBe("Work-shop");
    expect(show("Lass uns das offline besprechen")).toBe("Lass uns das off-line be-spre-chen");
    expect(show("Stakeholder")).toBe("Stake-hol-der");
  });

  it("leaves short words alone and round-trips via stripSoftHyphens", () => {
    expect(show("Retro")).toBe("Retro");
    const text = "Das Meeting hätte eine Mail sein können";
    expect(stripSoftHyphens(hyphenate(text))).toBe(text);
  });
});
