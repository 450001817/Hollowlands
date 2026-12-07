// A Soul Mage sprite that can be set alight with ghostly purple soul fire: flames licking up off the outline of their
// hands, and their eyes kindling with smaller wisps. The fire runs on the sprite's own pixel grid (a canvas the
// sprite's size plus a margin, scaled exactly like the sprite), so every flame pixel lines up with the art.
import { useEffect, useRef, useState } from 'react';
import { kitInfo, skinMask, useKitReady } from './character';

/** Coldest (unused) to hottest. */
const PALETTE = ['#000000', '#2a0d4f', '#45168a', '#6326b8', '#8240e0', '#a15ff5', '#c08cff', '#dcbcff', '#f1e4ff', '#ffffff'].map((h) => [
  parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);
const TOP = PALETTE.length - 1;
/** Margin around the sprite (in sprite pixels) for flames to rise into. */
const PAD_X = 14, PAD_TOP = 24;

export function SoulFireSprite({ src, sex, lit, alt = '', className = '' }: { src: string; sex: string; lit: boolean; alt?: string; className?: string }) {
  useKitReady();
  const info = kitInfo(sex);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [mask, setMask] = useState<Uint8ClampedArray | null>(null);
  // Read the sprite's own pixels: the fire needs to know where its hands and eyes are drawn.
  useEffect(() => {
    if (!info) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = info.w; c.height = info.h;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      setMask(ctx.getImageData(0, 0, info.w, info.h).data);
    };
    img.src = src;
  }, [src, info?.w, info?.h]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!lit || !info || !mask) return;
    const { w, h } = info;
    const W = w + PAD_X * 2, H = h + PAD_TOP;
    const ctx = canvas.current!.getContext('2d')!;
    const img = ctx.createImageData(W, H);
    const heat = new Float32Array(W * H);
    const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[(y * w + x) * 4 + 3] > 40;
    const luma = (x: number, y: number) => { const i = (y * w + x) * 4; return 0.3 * mask[i] + 0.59 * mask[i + 1] + 0.11 * mask[i + 2]; };
    const inRect = (x: number, y: number, [x0, y0, x1, y1]: number[]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    // Only bare skin burns: the hands and fingers, never the sleeve or robe around them.
    const skin = skinMask(sex);
    const isSkin = (x: number, y: number) => !skin || skin[(y * w + x) * 4 + 3] > 40;
    // Sources: the hands' upper outline (where flames lick upward), the hands themselves (a low glow), the eyes.
    const handTop: number[] = [], handAll: number[] = [], eyes: number[] = [];
    const at = (x: number, y: number) => (y + PAD_TOP) * W + (x + PAD_X);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!opaque(x, y)) continue;
      if (info.hands.some((r) => inRect(x, y, r)) && isSkin(x, y)) {
        handAll.push(at(x, y));
        // Flames lick up from every hand pixel with open air (or cloth) above it.
        if (!opaque(x, y - 1) || !isSkin(x, y - 1)) handTop.push(at(x, y));
      }
      if (info.eyes.some((r) => inRect(x, y, r)) && luma(x, y) < 55) eyes.push(at(x, y));
    }
    const eyeSet = new Set(eyes);
    const inSprite = (p: number) => { const x = (p % W) - PAD_X, y = Math.floor(p / W) - PAD_TOP; return opaque(x, y); };
    const solid = new Uint8Array(W * H);
    for (let p = 0; p < W * H; p++) solid[p] = inSprite(p) ? 1 : 0;

    const start = performance.now();
    let raf = 0, last = 0;
    const tick = (ramp: number) => {
      // Heat rises a row, flickering sideways and cooling as it goes.
      for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
        const r = Math.random();
        const sx = Math.min(W - 1, Math.max(0, x + (r < 0.22 ? -1 : r > 0.78 ? 1 : 0)));
        heat[y * W + x] = Math.max(0, heat[(y + 1) * W + sx] - Math.random() * 0.72 - 0.07);
      }
      for (let x = 0; x < W; x++) heat[(H - 1) * W + x] = 0;
      for (const p of handAll) heat[p] = Math.max(heat[p], 3.5 * ramp);
      for (const p of handTop) heat[p] = Math.max(heat[p], TOP * ramp * (0.65 + 0.35 * Math.random()));
      for (const p of eyes) heat[p] = Math.max(heat[p], 3.6 * ramp * (0.75 + 0.25 * Math.random()));
    };
    const draw = () => {
      for (let p = 0; p < W * H; p++) {
        const i = p * 4;
        const k = Math.min(TOP, Math.round(heat[p]));
        if (eyeSet.has(p) && k > 0) { // the eyes burn violet-white
          const c = PALETTE[Math.min(TOP, k + 2)];
          img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
          continue;
        }
        if (k <= 0) { img.data[i + 3] = 0; continue; }
        const c = PALETTE[k];
        img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2];
        // Over the sprite the fire is a translucent glaze (the art shows through, lit); in the air it is a ghostly flame.
        img.data[i + 3] = solid[p] ? Math.min(120, 18 + k * 13) : k < 2 ? 90 : k < 4 ? 170 : 230;
      }
      ctx.putImageData(img, 0, 0);
    };
    const step = (now: number) => {
      raf = requestAnimationFrame(step);
      if (now - last < 50) return; // ~20 fps: a pixel-art flicker
      last = now;
      tick(Math.min(1, (now - start) / 450)); // the fire catches over half a second
      draw();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [lit, info, mask, sex]);

  const style = info ? {
    left: `${(-PAD_X / info.w) * 100}%`, top: `${(-PAD_TOP / info.h) * 100}%`,
    width: `${((info.w + PAD_X * 2) / info.w) * 100}%`, height: `${((info.h + PAD_TOP) / info.h) * 100}%`,
  } : undefined;
  return (
    <span className={`sf-wrap ${lit ? 'lit' : ''} ${className}`}>
      <img className="sf-sprite" src={src} alt={alt} draggable={false} />
      {lit && info && <canvas ref={canvas} className="sf-fire" width={info.w + PAD_X * 2} height={info.h + PAD_TOP} style={style} />}
    </span>
  );
}
