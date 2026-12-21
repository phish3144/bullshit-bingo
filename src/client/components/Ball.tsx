import { colorOf, initials } from "../lib/format";

interface Props {
  name: string;
  color: string | null | undefined;
  emoji?: string | null;
  size?: "sm" | "md" | "lg";
  online?: boolean;
}

/** Avatar as a bingo ball: player colour with a white centre showing emoji or initials. */
export function Ball({ name, color, emoji, size = "md", online }: Props) {
  return (
    <span class={`ball ball-${size}`} style={{ "--c": colorOf(color) }} aria-hidden="true">
      <span class={emoji ? "emo" : "ini"}>{emoji || initials(name)}</span>
      {online !== undefined && <i class={`dot ${online ? "on" : "off"}`} />}
    </span>
  );
}
