// Animated soul fire for the six braziers in the landing art (public/front/landing.png, 688×384).
// Each flame is a small pixel-fire simulation at the art's own pixel size, drawn over the brazier it belongs to.
// Its colours and resting shape are read from the painted flame itself when the page loads: the painted flame is
// always kept lit underneath the moving tongues, so the static art never shows through.
import { useEffect, useRef } from 'react';

export const LANDING_W = 688, LANDING_H = 384;

/** A brazier: the painted flame's box (art pixels; bottom = the bowl's rim) and how far its tongues may rise above. */
interface Brazier { x0: number; x1: number; y0: number; y1: number; rise: number }
const BRAZIERS: Brazier[] = [
  { x0: 80, x1: 119, y0: 248, y1: 289, rise: 12 }, // large, left
  { x0: 568, x1: 612, y0: 248, y1: 289, rise: 12 }, // large, right
  { x0: 204, x1: 226, y0: 226, y1: 252, rise: 8 }, // middle
  { x0: 459, x1: 480, y0: 226, y1: 252, rise: 8 },
  { x0: 266, x1: 280, y0: 217, y1: 231, rise: 5 }, // far
  { x0: 408, x1: 422, y0: 217, y1: 231, rise: 5 },
];
const FPS = 12;

const lum = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
/** Soul fire in the art: violet to white, with red and blue well above green. */
const isFlame = (r: number, g: number, b: number) => b > 150 && r > 120 && g < Math.min(r, b) - 25 && lum(r, g, b) > 110;

interface Flame {
  b: Brazier; w: number; h: number; top: number;
  ramp: [number, number, number][]; // darkest to brightest, from the painted flame
  base: Float32Array; // the painted flame as heat (0..1), fixed
  heat: Float32Array; // the moving fire
  ctx: CanvasRenderingContext2D; img: ImageData;
  sparks: { x: number; y: number; life: number }[];
}

/** Read each painted flame: its shape as heat (by brightness) and its colours, darkest to brightest. */
function readFlames(art: ImageData, canvases: HTMLCanvasElement[]): Flame[] {
  return BRAZIERS.map((b, k) => {
    const w = b.x1 - b.x0 + 1, top = b.y0 - b.rise, h = b.y1 - top + 1;
    const base = new Float32Array(w * h);
    const cols: [number, number, number, number][] = [];
    for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) {
      const i = (y * art.width + x) * 4, r = art.data[i], g = art.data[i + 1], bl = art.data[i + 2];
      if (!isFlame(r, g, bl)) continue;
      const l = lum(r, g, bl);
      cols.push([r, g, bl, l]);
      base[(y - top) * w + (x - b.x0)] = l;
    }
    cols.sort((a, c) => a[3] - c[3]);
    const lo = cols[0]?.[3] ?? 110, hi = cols[cols.length - 1]?.[3] ?? 240;
    for (let i = 0; i < base.length; i++) if (base[i]) base[i] = 0.25 + 0.75 * ((base[i] - lo) / Math.max(1, hi - lo));
    // Seven colours across the flame's own range, plus a deep violet for the dying tips.
    const ramp: [number, number, number][] = [[58, 22, 110]];
    for (let s = 0; s < 7; s++) { const c = cols[Math.min(cols.length - 1, Math.floor(((s + 0.5) / 7) * cols.length))] ?? [150, 80, 220]; ramp.push([c[0], c[1], c[2]]); }
    const cv = canvases[k];
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d')!;
    return { b, w, h, top, ramp, base, heat: new Float32Array(w * h), ctx, img: ctx.createImageData(w, h), sparks: [] };
  });
}

/** Smooth value noise in 0..1. */
function noise(x: number, y: number) {
  const hash = (i: number, j: number) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** One step of the fire: heat rises from the bowl, drifting and cooling; the painted flame stays lit beneath. */
function step(f: Flame, t: number) {
  const { w, h, heat, base } = f;
  // Seed the bottom rows across the painted flame's foot.
  for (let x = 0; x < w; x++) {
    let foot = 0;
    for (let y = h - 1; y >= h - 4; y--) foot = Math.max(foot, base[y * w + x]);
    heat[(h - 1) * w + x] = foot ? 0.8 + 0.2 * noise(x * 0.5 + f.b.x0, t * 4) : 0;
  }
  // Rise: each pixel takes heat from below (shifted by a slow sway), losing some.
  const sway = Math.sin(t * 1.3 + f.b.x0) * 0.8;
  // Cooling per row: tongues reach a little past the painted flame's top, cool faster toward the sides (so the fire
  // tapers to points), and are carved by a smooth noise field scrolling upward, so the fire splits into a few clear
  // tongues that lick up and break off, rather than speckle.
  const cool = 0.85 / ((f.b.y1 - f.b.y0) + f.b.rise * 0.6);
  const cx = (w - 1) / 2, sc = 6 / Math.max(8, w);
  const next = new Float32Array(heat.length);
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) {
    const sx = Math.min(w - 2, Math.max(1, x + Math.round(sway * (1 - y / h))));
    const r = (y + 1) * w;
    const below = heat[r + sx] * 0.5 + (heat[r + sx - 1] + heat[r + sx + 1]) * 0.25;
    const edge = Math.abs(x - cx) / (w / 2);
    const n = noise(x * sc + f.b.x0, (y + t * 9) * sc * 1.4);
    next[y * w + x] = Math.max(0, below - cool * (0.3 + 1.9 * n) * (1 + 2.5 * edge * edge));
  }
  next.set(heat.subarray((h - 1) * w), (h - 1) * w);
  heat.set(next);
  // Sparks: now and then a mote breaks off the top and drifts up.
  if (Math.random() < 0.12 * (w / 20)) f.sparks.push({ x: w / 2 + (Math.random() - 0.5) * w * 0.5, y: h - (f.b.y1 - f.b.y0) * 0.8, life: 1 });
  for (const s of f.sparks) { s.y -= 0.8 + Math.random() * 0.6; s.x += Math.sin(t * 3 + s.y) * 0.4; s.life -= 0.08; }
  f.sparks = f.sparks.filter((s) => s.life > 0 && s.y > 0);
}

function draw(f: Flame, flicker: number) {
  const { w, h, heat, base, ramp, img } = f;
  const d = img.data;
  for (let q = 0; q < w * h; q++) {
    // The painted flame never goes out (it flickers a little); the moving fire adds to it and licks above it.
    const v = Math.max(heat[q] * (base[q] ? 1 : 0.85), base[q] * flicker);
    const i = q * 4;
    if (v < 0.12) { d[i + 3] = 0; continue; }
    const c = ramp[Math.min(ramp.length - 1, Math.floor(v * ramp.length))];
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  for (const s of f.sparks) {
    const x = Math.round(s.x), y = Math.round(s.y);
    if (x < 0 || x >= w || y < 0 || y >= h) continue;
    const c = ramp[s.life > 0.5 ? ramp.length - 2 : 3], i = (y * w + x) * 4;
    d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
  }
  f.ctx.putImageData(img, 0, 0);
}

/** The six brazier flames, laid over the landing art (place inside a box that has the art's aspect ratio). */
export function SoulBraziers({ src }: { src: string }) {
  const refs = useRef<HTMLCanvasElement[]>([]);
  useEffect(() => {
    let raf = 0, alive = true, flames: Flame[] = [];
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const im = new Image();
    im.onload = () => {
      if (!alive) return;
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
      const x = c.getContext('2d', { willReadFrequently: true })!;
      x.drawImage(im, 0, 0);
      flames = readFlames(x.getImageData(0, 0, im.width, im.height), refs.current);
      let last = 0;
      const tick = (now: number) => {
        if (!alive) return;
        if (now - last >= 1000 / FPS) {
          last = now;
          const t = now / 1000;
          for (const f of flames) { step(f, t); draw(f, 0.9 + Math.random() * 0.1); }
        }
        if (!still) raf = requestAnimationFrame(tick);
      };
      // Warm the fire up so it is already burning on the first frame.
      for (let k = 0; k < 20; k++) for (const f of flames) step(f, k / FPS);
      raf = requestAnimationFrame(tick);
    };
    im.src = src;
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [src]);
  return (
    <>
      {BRAZIERS.map((b, k) => {
        const top = b.y0 - b.rise;
        return (
          <canvas key={k} ref={(el) => { if (el) refs.current[k] = el; }} className="soul-brazier" aria-hidden
            style={{ left: `${(b.x0 / LANDING_W) * 100}%`, top: `${(top / LANDING_H) * 100}%`, width: `${((b.x1 - b.x0 + 1) / LANDING_W) * 100}%`, height: `${((b.y1 - top + 1) / LANDING_H) * 100}%` }} />
        );
      })}
    </>
  );
}
