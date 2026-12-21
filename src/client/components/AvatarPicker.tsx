import { AVATAR_COLOR_IDS, AVATAR_COLORS, AVATAR_EMOJIS } from "../../shared/data/avatars";

interface Props {
  color: string;
  emoji: string | null;
  onColor: (c: string) => void;
  onEmoji: (e: string | null) => void;
}

const COLOR_NAMES: Record<string, string> = {
  c01: "Pink",
  c02: "Orange",
  c03: "Senf",
  c04: "Grün",
  c05: "Petrol",
  c06: "Blau",
  c07: "Königsblau",
  c08: "Violett",
  c09: "Magenta",
  c10: "Rot",
  c11: "Oliv",
  c12: "Schiefer",
};

export function AvatarPicker({ color, emoji, onColor, onEmoji }: Props) {
  return (
    <div class="avatar-picker">
      <fieldset class="swatches">
        <legend class="lbl">Farbe</legend>
        <div class="swatch-row">
          {AVATAR_COLOR_IDS.map((id) => (
            <label key={id} class="swatch" style={{ "--c": AVATAR_COLORS[id] }} title={COLOR_NAMES[id]}>
              <input type="radio" name="avatar-color" value={id} checked={color === id} onChange={() => onColor(id)} />
              <span class="sr">{COLOR_NAMES[id] ?? id}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset class="emojis">
        <legend class="lbl">Emoji</legend>
        <div class="emoji-row">
          <label class="emo-opt" title="Kein Emoji (Initialen)">
            <input type="radio" name="avatar-emoji" checked={emoji === null} onChange={() => onEmoji(null)} />
            <span aria-hidden="true">Aa</span>
            <span class="sr">Kein Emoji, Initialen zeigen</span>
          </label>
          {AVATAR_EMOJIS.map((e) => (
            <label key={e} class="emo-opt">
              <input type="radio" name="avatar-emoji" value={e} checked={emoji === e} onChange={() => onEmoji(e)} />
              <span>{e}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
