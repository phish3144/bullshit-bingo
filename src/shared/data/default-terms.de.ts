// Default German term list (docs/PLAN.md, Anhang A). IDs are stable and never reused.
// Keep this list in sync with the plan; retired terms keep their id and get `retired: true`.

export type TermCategory = "buzz" | "call" | "phrase" | "corp" | "time";

export const TERM_CATEGORIES: { id: TermCategory; label: string }[] = [
  { id: "buzz", label: "Buzzwords" },
  { id: "call", label: "Video-Call-Pannen" },
  { id: "phrase", label: "Meeting-Floskeln" },
  { id: "corp", label: "Agil & Corporate" },
  { id: "time", label: "Zeit & Orga" },
];

export interface DefaultTerm {
  id: string;
  text: string;
  category: TermCategory;
  retired?: boolean;
}

export const DEFAULT_TERMS: DefaultTerm[] = [
  { id: "d001", text: "Synergie", category: "buzz" },
  { id: "d002", text: "Paradigmenwechsel", category: "buzz" },
  { id: "d003", text: "Low Hanging Fruits", category: "buzz" },
  { id: "d004", text: "Win-win-Situation", category: "buzz" },
  { id: "d005", text: "Mindset", category: "buzz" },
  { id: "d006", text: "Disruptiv", category: "buzz" },
  { id: "d007", text: "Skalierbar", category: "buzz" },
  { id: "d008", text: "Best Practice", category: "buzz" },
  { id: "d009", text: "Game Changer", category: "buzz" },
  { id: "d010", text: "Quick Win", category: "buzz" },
  { id: "d011", text: "Deep Dive", category: "buzz" },
  { id: "d012", text: "Big Picture", category: "buzz" },
  { id: "d013", text: "Mehrwert", category: "buzz" },
  { id: "d014", text: "Ganzheitlich", category: "buzz" },
  { id: "d015", text: "Learnings", category: "buzz" },
  { id: "d016", text: "Da könnte man doch KI nehmen", category: "buzz" },
  { id: "d017", text: "Du bist noch auf stumm", category: "call" },
  { id: "d018", text: "Könnt ihr meinen Bildschirm sehen?", category: "call" },
  { id: "d019", text: "Hört ihr mich?", category: "call" },
  { id: "d020", text: "Sorry, ich war auf mute", category: "call" },
  { id: "d021", text: "Du bist eingefroren", category: "call" },
  { id: "d022", text: "Ich hab dich kurz verloren", category: "call" },
  { id: "d023", text: "Mein Internet spinnt heute", category: "call" },
  { id: "d024", text: "Kind oder Haustier im Bild", category: "call" },
  { id: "d025", text: "Zwei reden gleichzeitig", category: "call" },
  { id: "d026", text: "Kannst du die Folie nochmal zurück?", category: "call" },
  { id: "d027", text: "Ich muss gleich in den nächsten Call", category: "call" },
  { id: "d028", text: "Jemand vergisst, sich stummzuschalten", category: "call" },
  { id: "d029", text: "Wer ist da gerade beigetreten?", category: "call" },
  { id: "d030", text: "Echo / Rückkopplung", category: "call" },
  { id: "d031", text: "Lass uns das offline besprechen", category: "phrase" },
  { id: "d032", text: "Lass uns das parken", category: "phrase" },
  { id: "d033", text: "Ich nehme das mal mit", category: "phrase" },
  { id: "d034", text: "Kurz zum Kontext …", category: "phrase" },
  { id: "d035", text: "Da bin ich ganz bei dir", category: "phrase" },
  { id: "d036", text: "Gute Frage!", category: "phrase" },
  { id: "d037", text: "Nur ganz kurz …", category: "phrase" },
  { id: "d038", text: "Habt ihr noch Fragen?", category: "phrase" },
  { id: "d039", text: "Lass uns einen Schritt zurückgehen", category: "phrase" },
  { id: "d040", text: "Das haben wir schon immer so gemacht", category: "phrase" },
  { id: "d041", text: "Am Ende des Tages …", category: "phrase" },
  { id: "d042", text: "Wer schreibt Protokoll?", category: "phrase" },
  { id: "d043", text: "Hast du meine Mail bekommen?", category: "phrase" },
  { id: "d044", text: "Dazu sollten wir mal ein Meeting machen", category: "phrase" },
  { id: "d045", text: "Ich muss da nochmal Rücksprache halten", category: "phrase" },
  { id: "d046", text: "Spannend!", category: "phrase" },
  { id: "d047", text: "Wir müssen die Leute abholen", category: "corp" },
  { id: "d048", text: "Alignment", category: "corp" },
  { id: "d049", text: "Commitment", category: "corp" },
  { id: "d050", text: "Stakeholder", category: "corp" },
  { id: "d051", text: "Iterativ", category: "corp" },
  { id: "d052", text: "MVP", category: "corp" },
  { id: "d053", text: "Roadmap", category: "corp" },
  { id: "d054", text: "Pain Points", category: "corp" },
  { id: "d055", text: "Out of the Box denken", category: "corp" },
  { id: "d056", text: "Auf dem gleichen Stand sein", category: "corp" },
  { id: "d057", text: "Wir sind etwas über der Zeit", category: "time" },
  { id: "d058", text: "Zeitnah", category: "time" },
  { id: "d059", text: "ASAP", category: "time" },
  { id: "d060", text: "Next Steps", category: "time" },
  { id: "d061", text: "Action Item", category: "time" },
  { id: "d062", text: "Dafür hab ich gerade keine Bandbreite", category: "time" },
  { id: "d063", text: "Auf dem Schirm haben", category: "time" },
  { id: "d064", text: "Kurz syncen", category: "time" },
];

export const ACTIVE_DEFAULT_TERMS = DEFAULT_TERMS.filter((t) => !t.retired);
