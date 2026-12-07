// Soul Mage sprites, built from the rig kit in public/rig (made by scripts/build-rig.mjs) and posed by the joint rig
// (src/rig/rig.ts). Skin and hair layers are stored as shade maps (grey levels 0, 64, 128, 192, 255) and painted with the
// chosen ramp at runtime. Still sprites (menus, map, duels) are the idle pose; the creator animates the same parts.
import { useSyncExternalStore } from 'react';
import { HAIR_COLORS, SKINS, hairShown, type Look, type Ramp } from '../campaign/profile';
import { cutParts, drawPose, outline, OUT_H, OUT_W, OX, OY, POSES, SKELETONS, N, type HandFrame, type HandTurn, type Parts, type Pose, type Skeleton } from '../rig/rig';

/** One layer: `rest` is drawn as is; `skin` and `hair` are shade maps painted with the skin or hair ramp. */
/** cut (robes): a mask of the body's pixels the robe hides, where the body would stick out past it. */
interface Layer { rest?: string; skin?: string; hair?: string; cut?: string }
/** hands: alternative hand frames (the base with only its hands redrawn), which poses switch between. */
interface SexKit { base: Layer; hair: (Layer | null)[]; face: (Layer | null)[]; robe: (Layer | null)[]; hands?: Partial<Record<HandFrame, Layer>>; handTurn?: HandTurn }
type Rect = [number, number, number, number];
interface Kit { size: number; m: SexKit; f: SexKit; eyes: Rect[]; hands: Rect[] }

/** The still sprite: this box of the 128 grid (the idle figure plus its outline). */
const SPRITE = { x: 25, y: 4, w: 78, h: 124 };

/** Where the casting hand is, as percentages of the sprite (the spell orb is drawn there). */
export function handAt(_sex: string): [number, number] { return [((88 - SPRITE.x) / SPRITE.w) * 100, ((80 - SPRITE.y) / SPRITE.h) * 100]; }

/** The translucent purple a soul is drawn in, darkest to lightest. */
const SOUL: Ramp = ['#1c0b33', '#3d1a6b', '#6a33b0', '#9d66e6', '#d9bcff'];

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
    im.src = `rig/${src}`;
  });
}
/** Load the kit and all its images (once). */
export function loadKit(): Promise<void> {
  loading ??= (async () => {
    try {
      const k: Kit = await (await fetch('rig/kit.json')).json();
      const files = new Set<string>();
      for (const sex of [k.m, k.f]) for (const l of [sex.base, ...sex.hair, ...sex.face, ...sex.robe, ...Object.values(sex.hands ?? {})]) if (l) for (const f of Object.values(l)) if (f) files.add(f);
      await Promise.all([...files].map(loadImg));
      kit = k;
    } catch { /* no kit yet: sprites stay empty */ }
    version++;
    for (const f of listeners) f();
  })();
  return loading;
}

const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
/** One kit image on the 128 grid, painted with a ramp if it is a shade map. */
function paint(file: string | undefined, ramp?: Ramp): ImageData | null {
  const im = file && imgs.get(file);
  if (!im) return null;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(im, 0, 0);
  const d = ctx.getImageData(0, 0, N, N);
  if (ramp) {
    const cols = ramp.map(hex);
    for (let i = 0; i < d.data.length; i += 4) {
      if (!d.data[i + 3]) continue;
      const col = cols[Math.min(cols.length - 1, Math.round(d.data[i] / 64))];
      d.data[i] = col[0]; d.data[i + 1] = col[1]; d.data[i + 2] = col[2];
    }
  }
  return d;
}
function layer(l: Layer | null | undefined, look: Look): ImageData[] {
  if (!l) return [];
  return [paint(l.rest), paint(l.skin, SKINS[look.skin]?.ramp ?? SKINS[0].ramp), paint(l.hair, HAIR_COLORS[look.hairColor]?.ramp ?? HAIR_COLORS[0].ramp)]
    .filter((d): d is ImageData => !!d);
}

/** Several images on the 128 grid as one, later ones on top. */
function flatten(ds: ImageData[]): ImageData {
  const out = new ImageData(N, N);
  for (const d of ds) for (let i = 0; i < d.data.length; i += 4) if (d.data[i + 3] > 40) { out.data[i] = d.data[i]; out.data[i + 1] = d.data[i + 1]; out.data[i + 2] = d.data[i + 2]; out.data[i + 3] = 255; }
  return out;
}

const skeleton = (look: Look): Skeleton => SKELETONS[look.sex] ?? SKELETONS.m;
const partsCache = new Map<string, Parts>();
/** The look cut into rig parts (cached); null until the kit has loaded. */
export function lookParts(look: Look): Parts | null {
  if (!kit) { void loadKit(); return null; }
  const key = JSON.stringify(look);
  let parts = partsCache.get(key);
  if (!parts) {
    const k = kit[look.sex] ?? kit.m;
    // Bottom to top: body, robe, face, hair.
    const over = [k.robe[look.robe], k.face[look.face], k.hair[hairShown(look.hair)]];
    // The robe's cut hides the body where it would stick out past the robe.
    const cut = paint(k.robe[look.robe]?.cut);
    const body = layer(k.base, look);
    if (cut) for (const d of body) for (let i = 3; i < d.data.length; i += 4) if (cut.data[i] > 40) d.data[i] = 0;
    const datas = [...body, ...over.flatMap((l) => layer(l, look))];
    // Each hand frame: its hands in place of the body's own, under the same robe (a sleeve still covers the wrist).
    const frames: Partial<Record<HandFrame, ImageData[]>> = {};
    // (The frame's own images are merged into one, which the rig reads alone for the hand itself.)
    for (const [frame, l] of Object.entries(k.hands ?? {}) as [HandFrame, Layer][]) frames[frame] = [flatten(layer(l, look)), ...over.flatMap((x) => layer(x, look))];
    parts = cutParts(datas, skeleton(look), frames, k.handTurn);
    if (partsCache.size > 60) partsCache.clear();
    partsCache.set(key, parts);
  }
  return parts;
}

/** Recolour a posed figure as its purple soul (translucent, lit by its own brightness). */
function soulTint(d: ImageData) {
  const cols = SOUL.map(hex);
  for (let i = 0; i < d.data.length; i += 4) {
    if (!d.data[i + 3]) continue;
    const lum = (0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2]) / 255;
    const c = cols[Math.min(cols.length - 1, Math.floor(Math.min(1, lum * 1.6) * cols.length))];
    d.data[i] = c[0]; d.data[i + 1] = c[1]; d.data[i + 2] = c[2]; d.data[i + 3] = Math.round(d.data[i + 3] * 0.78);
  }
}

/**
 * Draw a look in a pose onto a OUT_W×OUT_H canvas context: the body (or its soul), with a bold outline so the figure
 * stands out against busy backgrounds. Returns false until the kit has loaded.
 */
export function drawLook(ctx: CanvasRenderingContext2D, look: Look, pose: Pose, soul = false): boolean {
  const parts = lookParts(look);
  if (!parts) return false;
  drawPose(ctx, parts, skeleton(look), pose, null);
  const d = ctx.getImageData(0, 0, OUT_W, OUT_H);
  if (soul) soulTint(d);
  outline(d, soul ? [14, 5, 32] : [6, 3, 10], soul ? 210 : 255);
  ctx.putImageData(d, 0, 0);
  return true;
}

let scratch: CanvasRenderingContext2D | null = null;
const posed = () => {
  if (!scratch) { const c = document.createElement('canvas'); c.width = OUT_W; c.height = OUT_H; scratch = c.getContext('2d', { willReadFrequently: true })!; }
  return scratch;
};
/** The still sprite's box on the posed canvas. */
const spriteBox = () => [OX + SPRITE.x, OY + SPRITE.y, SPRITE.w, SPRITE.h] as const;

const cache = new Map<string, string>();
/** A data URL of the character (or its purple soul), standing at rest; '' until the kit has loaded. */
export function characterUrl(look: Look, soul = false): string {
  if (!kit) { void loadKit(); return ''; }
  const key = `${JSON.stringify(look)}|${soul}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const ctx = posed();
  if (!drawLook(ctx, look, POSES.idle, soul)) return '';
  const out = document.createElement('canvas');
  out.width = SPRITE.w; out.height = SPRITE.h;
  out.getContext('2d')!.drawImage(ctx.canvas, ...spriteBox(), 0, 0, SPRITE.w, SPRITE.h);
  const url = out.toDataURL();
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
export function kitInfo(_sex: string): { w: number; h: number; eyes: Rect[]; hands: Rect[] } | null {
  if (!kit) return null;
  const move = ([x0, y0, x1, y1]: Rect): Rect => [x0 - SPRITE.x, y0 - SPRITE.y, x1 - SPRITE.x, y1 - SPRITE.y];
  return { w: SPRITE.w, h: SPRITE.h, eyes: kit.eyes.map(move), hands: kit.hands.map(move) };
}
/** Re-render once the kit has loaded. */
export function useKitReady() { useSyncExternalStore(subscribe, () => version); }

const skinCache = new Map<string, Uint8ClampedArray>();
/** The bare skin of a body type, as RGBA at sprite size and in the still pose: soul fire follows the real hands. */
export function skinMask(sex: string): Uint8ClampedArray | null {
  if (!kit) return null;
  const s = sex === 'f' ? 'f' : 'm';
  const hit = skinCache.get(s);
  if (hit) return hit;
  const skin = paint(kit[s].base.skin, SKINS[0].ramp);
  if (!skin) return null;
  const ctx = posed();
  drawPose(ctx, cutParts([skin], SKELETONS[s]), SKELETONS[s], POSES.idle, null);
  const mask = ctx.getImageData(...spriteBox()).data;
  skinCache.set(s, mask);
  return mask;
}
