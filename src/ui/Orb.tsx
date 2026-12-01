// A swirling orb of soul energy, drawn as dithered pixel art on a small canvas every frame.
import { useEffect, useRef } from 'react';

const PALETTE = ['#12061f', '#2a0f4a', '#4a1a80', '#7433c2', '#a463f0', '#d2a6ff', '#f4e8ff'].map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);

interface Mote { a: number; r: number; speed: number; tilt: number; phase: number }

/** `res`: the canvas's own pixel size (it is scaled up, pixelated, to the element's size). */
export function Orb({ res = 96, className = '', intensity = 1 }: { res?: number; className?: string; intensity?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    const W = res, c = (W - 1) / 2, R = W * 0.28;
    const img = ctx.createImageData(W, W);
    const motes: Mote[] = Array.from({ length: Math.round(W * 0.6) }, () => ({
      a: Math.random() * Math.PI * 2, r: 1.15 + Math.random() * 0.55, speed: (0.5 + Math.random() * 1.1) * (Math.random() < 0.8 ? 1 : -1),
      tilt: 0.25 + Math.random() * 0.45, phase: Math.random() * 6,
    }));
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    const t0 = performance.now();
    const frame = (now: number) => {
      const t = (now - t0) / 1000;
      const d = img.data;
      const pulse = 1 + 0.04 * Math.sin(t * 2.1) * intensity;
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        const dx = (x - c) / (R * pulse), dy = (y - c) / (R * pulse);
        const r = Math.sqrt(dx * dx + dy * dy);
        let v: number;
        if (r < 1) {
          const ang = Math.atan2(dy, dx);
          const swirl = 0.5 + 0.5 * Math.sin(5 * ang + 9 * r - t * 3.2 + 1.6 * Math.sin(t * 0.8 + r * 5));
          const swirl2 = 0.5 + 0.5 * Math.sin(-3 * ang + 6 * r + t * 2.1);
          v = 0.25 + 0.55 * (1 - r) ** 0.7 + 0.32 * swirl * (1 - r * 0.4) + 0.12 * swirl2;
          if (r > 0.86) v += (r - 0.86) * 2.2; // bright rim
          v = Math.min(1, v);
        } else {
          v = 0.42 * Math.max(0, 1 - (r - 1) / 0.9) ** 2 * (0.85 + 0.15 * Math.sin(t * 3 + r * 6)); // halo
        }
        const i = (y * W + x) * 4;
        const q = v * (PALETTE.length - 1) + BAYER[(y & 3) * 4 + (x & 3)] * 0.9;
        const k = Math.max(0, Math.min(PALETTE.length - 1, Math.round(q)));
        if (r >= 1 && k === 0) { d[i + 3] = 0; continue; }
        const col = PALETTE[k];
        d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = r < 1 ? 255 : Math.min(255, 90 + k * 40);
      }
      // Motes circling the orb on tilted orbits; hidden while behind it.
      for (const m of motes) {
        const a = m.a + t * m.speed;
        for (let k = 0; k < 4; k++) {
          const ak = a - k * 0.09 * Math.sign(m.speed);
          const rr = m.r * R * (1 + 0.05 * Math.sin(t * 2 + m.phase));
          const x = Math.round(c + Math.cos(ak) * rr), y = Math.round(c + Math.sin(ak) * rr * m.tilt);
          const behind = Math.sin(ak) < 0 && Math.hypot(x - c, y - c) < R * pulse;
          if (behind || x < 0 || y < 0 || x >= W || y >= W) continue;
          const col = PALETTE[Math.max(3, PALETTE.length - 1 - k)];
          const i = (y * W + x) * 4;
          d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 255 - k * 45;
        }
      }
      ctx.putImageData(img, 0, 0);
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [res, intensity]);
  return <canvas ref={ref} width={res} height={res} className={`orb ${className}`} />;
}
