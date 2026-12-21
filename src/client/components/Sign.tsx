// Neon sign "BULLSHIT BINGO" from Entwurf 2.
export function Sign({ size = "hero" }: { size?: "hero" | "bar" }) {
  return (
    <span class={`sign sign-${size}`} aria-label="Bullshit Bingo" role="img">
      <span class="flick">Bullshit</span>
      {size === "hero" ? <br /> : " "}
      <span class="c">Bingo</span>
    </span>
  );
}

export function Hero({ compact = false, tagline = true }: { compact?: boolean; tagline?: boolean }) {
  return (
    <div class={`hero bulbs${compact ? " compact" : ""}`}>
      <h1 class="hero-h">
        <Sign size="hero" />
      </h1>
      {tagline && !compact && <p>Das Spiel für Meetings, die auch eine E-Mail hätten sein können.</p>}
    </div>
  );
}

const BALL_COLORS = ["var(--pink)", "var(--cyan)", "var(--yellow)", "var(--green)", "var(--orange)"];

/** The five B-I-N-G-O balls. */
export function BingoBalls({ class: cls = "bhead" }: { class?: string }) {
  return (
    <div class={cls} aria-hidden="true">
      {[..."BINGO"].map((ch, i) => (
        <span key={ch} style={{ "--c": BALL_COLORS[i] }}>
          {ch}
        </span>
      ))}
    </div>
  );
}
