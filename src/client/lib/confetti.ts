// Canvas confetti for the own BINGO (only when loud effects are allowed).
const COLORS = ["#ff3d8b", "#2ee6ff", "#ffd23f", "#45f08a", "#ff8a3d", "#ffffff", "#b46bff"];
let run = 0;

export function confetti(n = 220, durationMs = 3400): void {
  const cv = document.createElement("canvas");
  cv.className = "confetti";
  cv.setAttribute("aria-hidden", "true");
  document.body.appendChild(cv);
  const W = innerWidth;
  const H = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  cv.width = W * dpr;
  cv.height = H * dpr;
  const ctx = cv.getContext("2d");
  if (!ctx) {
    cv.remove();
    return;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const parts = Array.from({ length: n }, (_, k) => {
    const side = k % 2 ? 1 : -1;
    return {
      x: side > 0 ? W * 0.1 : W * 0.9,
      y: H * 0.75,
      vx: -side * (3 + Math.random() * 9),
      vy: -(9 + Math.random() * 11),
      r: Math.random() * 6,
      vr: (Math.random() - 0.5) * 0.4,
      c: COLORS[Math.floor(Math.random() * COLORS.length)]!,
      s: 5 + Math.random() * 7,
      shape: Math.floor(Math.random() * 2),
      wob: Math.random() * 6,
    };
  });
  const id = ++run;
  const t0 = performance.now();
  const frame = (t: number) => {
    const age = t - t0;
    if (id !== run || age > durationMs + 600) {
      cv.remove();
      return;
    }
    ctx.clearRect(0, 0, W, H);
    ctx.globalAlpha = age > durationMs ? Math.max(0, 1 - (age - durationMs) / 600) : 1;
    for (const p of parts) {
      p.vy += 0.32;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx + Math.sin(t / 200 + p.wob) * 0.8;
      p.y += p.vy;
      p.r += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.r);
      ctx.fillStyle = p.c;
      if (p.shape === 0) ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
      else {
        ctx.beginPath();
        ctx.arc(0, 0, p.s / 2.6, 0, 7);
        ctx.fill();
      }
      ctx.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function stopConfetti(): void {
  run++;
}
