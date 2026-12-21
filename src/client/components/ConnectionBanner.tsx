import { useEffect, useState } from "preact/hooks";
import type { RoomStore } from "../state/room-store";

/** "Verbinde neu …" / offline notice. Marking is paused while this is visible. */
export function ConnectionBanner({ store }: { store: RoomStore }) {
  const status = store.status.value;
  const info = store.statusInfo.value;
  const [, force] = useState(0);
  useEffect(() => {
    if (status !== "reconnecting" || !info.retryAt) return;
    const t = setInterval(() => force((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [status, info.retryAt]);

  if (!store.welcomed.value || status === "online" || status === "stopped") return null;
  const secs = info.retryAt ? Math.max(0, Math.ceil((info.retryAt - Date.now()) / 1000)) : 0;
  const offline = status === "offline";
  return (
    <div class={`conn ${offline ? "offline" : "reconnecting"}`} role="status" data-testid="connection-banner">
      <span class="spin" aria-hidden="true" />
      <span class="conn-t">
        {offline ? (
          <>
            <b>Offline</b> – Markieren pausiert, bis du wieder online bist.
          </>
        ) : (
          <>
            <b>Verbinde neu …</b> Markieren pausiert
            {secs > 0 ? ` · nächster Versuch in ${secs} s` : ""}
          </>
        )}
      </span>
      {!offline && (
        <button type="button" class="btn ghost xs" onClick={() => store.reconnectNow()}>
          Jetzt
        </button>
      )}
    </div>
  );
}
