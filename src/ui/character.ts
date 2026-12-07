import { hairShown } from '../campaign/profile';
// Builds Soul Mage sprites from the layered kit in public/chars (made by scripts/build-chars.mjs).
// Skin and hair layers are stored as shade maps (grey levels 0, 64, 128, 192, 255) and painted with the chosen ramp at runtime.
import { useSyncExternalStore } from 'react';
import { HAIR_COLORS, SKINS, type Look, type Ramp } from '../campaign/profile';

/** One layer: `rest` is drawn as is; `skin` and `hair` are shade maps painted with the skin or hair ramp. */
interface Layer { rest?: string; skin?: string; hair?: string }
interface SexKit { base: Layer; hair: (Layer | null)[]; face: (Layer | null)[]; robe: (Layer | null)[] }
type Rect = [number, number, number, number];
interface Kit { w: number; h: number; m: SexKit; f: SexKit; hand?: Record<string, [number, number]>; eyes?: Record<string, Rect[]>; hands?: Record<string, Rect> }

/** Where the casting hands are, as percentages of the sprite (the spell orb is drawn there). */
export function handAt(sex: string): [number, number] { return kit?.hand?.[sex] ?? [75, 33]; }

/** A bold outline: every empty pixel touching the figure (including diagonally) is filled with `col`. */
function outline(ctx: CanvasRenderingContext2D, w: number, h: number, col: number[], alpha: number) {
  const d = ctx.getImageData(0, 0, w, h);
  const a = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) a[p] = d.data[p * 4 + 3] > 40 ? 1 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (a[p]) continue;
    let near = false;
    for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && a[ny * w + nx]) { near = true; break; }
    }
    if (!near) continue;
    d.data[p * 4] = col[0]; d.data[p * 4 + 1] = col[1]; d.data[p * 4 + 2] = col[2]; d.data[p * 4 + 3] = alpha;
  }
  ctx.putImageData(d, 0, 0);
}

/** The translucent purple a soul is drawn in, darkest to lightest. */
const SOUL: Ramp = ['#1c0b33', '#3d1a6b', '#6a33b0', '#9d66e6', '#d9bcff'];

declare const __CHARS_VERSION__: string | undefined;
/** The kit's build hash: the server lets browsers keep public files for a week, so a changed kit needs new URLs. */
const V = typeof __CHARS_VERSION__ === 'undefined' ? '' : `?v=${__CHARS_VERSION__}`;

let kit: Kit | null = null;
let loading: Promise<void> | null = null;
const imgs = new Map<string, HTMLImageElement>();
const listeners = new Set<() => void>();
let version = 0;

function loadImg(src: string) {
  return new Promise<void>((res) => {
    const im = new Image();
    im.onload = () => { imgs.set(src, im); res(); };
    im.onerror = () => res();
    im.src = `chars/${src}${V}`;
  });
}
/** Load the kit and all its images (once). */
export function loadKit(): Promise<void> {
  loading ??= (async () => {
    try {
      const k: Kit = await (await fetch(`chars/kit.json${V}`)).json();
      const files = new Set<string>();
      for (const sex of [k.m, k.f]) for (const l of [sex.base, ...sex.hair, ...sex.face, ...sex.robe]) if (l) for (const f of Object.values(l)) if (f) files.add(f);
      await Promise.all([...files].map(loadImg));
      kit = k;
    } catch { /* no kit yet: sprites stay empty */ }
    version++;
    for (const f of listeners) f();
  })();
  return loading;
}

const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function paint(ctx: CanvasRenderingContext2D, file: string | undefined, ramp?: Ramp) {
  const im = file && imgs.get(file);
  if (!im) return;
  if (!ramp) { ctx.drawImage(im, 0, 0); return; }
  const t = document.createElement('canvas');
  t.width = im.width; t.height = im.height;
  const tc = t.getContext('2d')!;
  tc.drawImage(im, 0, 0);
  const d = tc.getImageData(0, 0, t.width, t.height);
  const cols = ramp.map(hex);
  for (let i = 0; i < d.data.length; i += 4) {
    if (!d.data[i + 3]) continue;
    const c = cols[Math.min(cols.length - 1, Math.round(d.data[i] / 64))];
    d.data[i] = c[0]; d.data[i + 1] = c[1]; d.data[i + 2] = c[2];
  }
  tc.putImageData(d, 0, 0);
  ctx.drawImage(t, 0, 0);
}
function layer(ctx: CanvasRenderingContext2D, l: Layer | null | undefined, look: Look) {
  if (!l) return;
  paint(ctx, l.rest);
  paint(ctx, l.skin, SKINS[look.skin]?.ramp ?? SKINS[0].ramp);
  paint(ctx, l.hair, HAIR_COLORS[look.hairColor]?.ramp ?? HAIR_COLORS[0].ramp);
}

const cache = new Map<string, string>();
/** A data URL of the character (or its purple soul); '' until the kit has loaded. */
export function characterUrl(look: Look, soul = false): string {
  if (!kit) { void loadKit(); return ''; }
  const key = `${JSON.stringify(look)}|${soul}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const k = kit[look.sex] ?? kit.m;
  const cv = document.createElement('canvas');
  cv.width = kit.w; cv.height = kit.h;
  const ctx = cv.getContext('2d')!;
  layer(ctx, k.base, look);
  layer(ctx, k.robe[look.robe], look);
  layer(ctx, k.face[look.face], look);
  layer(ctx, k.hair[hairShown(look.hair)], look);
  if (soul) {
    const d = ctx.getImageData(0, 0, cv.width, cv.height);
    const cols = SOUL.map(hex);
    for (let i = 0; i < d.data.length; i += 4) {
      if (!d.data[i + 3]) continue;
      const lum = (0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2]) / 255;
      const c = cols[Math.min(cols.length - 1, Math.floor(Math.min(1, lum * 1.6) * cols.length))];
      d.data[i] = c[0]; d.data[i + 1] = c[1]; d.data[i + 2] = c[2]; d.data[i + 3] = Math.round(d.data[i + 3] * 0.78);
    }
    ctx.putImageData(d, 0, 0);
  }
  // A bold outline so the figure stands out against busy backgrounds.
  outline(ctx, cv.width, cv.height, soul ? [14, 5, 32] : [6, 3, 10], soul ? 210 : 255);
  const url = cv.toDataURL();
  cache.set(key, url);
  return url;
}

const subscribe = (f: () => void) => { listeners.add(f); void loadKit(); return () => { listeners.delete(f); }; };
/** The character's sprite URL, re-rendering once the kit has loaded. */
export function useCharacter(look: Look | undefined, soul = false): string {
  useSyncExternalStore(subscribe, () => version);
  return look ? characterUrl(look, soul) : '';
}

/** Sprite size and where the eyes and hands are (sprite pixels), once the kit has loaded. */
export function kitInfo(sex: string): { w: number; h: number; eyes: Rect[]; hands: Rect } | null {
  if (!kit?.eyes || !kit.hands) return null;
  return { w: kit.w, h: kit.h, eyes: kit.eyes[sex] ?? kit.eyes.m, hands: kit.hands[sex] ?? kit.hands.m };
}
/** Re-render once the kit has loaded. */
export function useKitReady() { useSyncExternalStore(subscribe, () => version); }
/** The bare skin of a body type (the base's skin layer), as RGBA at sprite size: soul fire follows the real hands. */
export function skinMask(sex: string): Uint8ClampedArray | null {
  const file = kit?.[sex === 'f' ? 'f' : 'm'].base.skin;
  const im = file && imgs.get(file);
  if (!kit || !im) return null;
  const c = document.createElement('canvas');
  c.width = kit.w; c.height = kit.h;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(im, 0, 0);
  return ctx.getImageData(0, 0, kit.w, kit.h).data;
}
