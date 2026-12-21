import { useId } from "preact/hooks";
import { formatRoomCode } from "../../shared/roomcode";
import { copyText } from "../lib/clipboard";
import { roomUrl } from "../router";
import { toast } from "../state/ui";

export async function copyRoomLink(code: string): Promise<void> {
  const ok = await copyText(roomUrl(code));
  toast(
    ok ? "📋 Link kopiert – ab in den Meeting-Chat!" : "Kopieren ging nicht – bitte Link markieren und kopieren.",
    ok ? "success" : "error",
  );
}

export function LedCode({ code }: { code: string }) {
  return (
    <div class="led-code" data-testid="room-code" role="img" aria-label={`Raumcode ${[...code].join(" ")}`}>
      {formatRoomCode(code)}
    </div>
  );
}

export function ShareBox({ code }: { code: string }) {
  const id = useId();
  return (
    <div class="share">
      <label class="sr" for={id}>
        Einladungslink
      </label>
      <input
        id={id}
        class="inp"
        readOnly
        value={roomUrl(code)}
        data-testid="share-link"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button type="button" class="btn cyan sm" data-testid="copy-link" onClick={() => void copyRoomLink(code)}>
        Link kopieren
      </button>
    </div>
  );
}
