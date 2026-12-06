// Shared card-render fixes used by flip-souls.mjs and retext-cards.mjs.
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

/** Where the illustration sits on a 750×1050 render, by card kind (it is drawn 5.5× the 108×92 original). */
export const ART_WINDOW = { creature: { left: 72, top: 90 }, spell: { left: 72, top: 100 }, starter: { left: 72, top: 86 }, w: 594, h: 506 };

/**
 * Which pixels of the art window are illustration (true) rather than frame. The frame draws a dark outline around
 * the window; everything that can be reached from the window's edge without crossing that outline is frame.
 */
export function artMask(img, kind) {
  const { left, top } = ART_WINDOW[kind], W = ART_WINDOW.w, H = ART_WINDOW.h;
  const dark = (x, y) => { const i = ((top + y) * img.W + left + x) * 4; return 0.3 * img.data[i] + 0.59 * img.data[i + 1] + 0.11 * img.data[i + 2] < 24; };
  const outside = new Uint8Array(W * H);
  const stack = [];
  for (let x = 0; x < W; x++) { stack.push([x, 0], [x, H - 1]); }
  for (let y = 0; y < H; y++) { stack.push([0, y], [W - 1, y]); }
  while (stack.length) {
    const [x, y] = stack.pop();
    if (x < 0 || y < 0 || x >= W || y >= H || outside[y * W + x] || dark(x, y)) continue;
    outside[y * W + x] = 1;
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  // Inside = not reachable from the edge; the outline ring itself (dark, touching the outside) stays frame.
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (outside[y * W + x]) continue;
    let ring = false;
    if (dark(x, y)) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && outside[ny * W + nx]) ring = true;
    }
    mask[y * W + x] = ring ? 0 : 1;
  }
  return mask;
}

/** Every card with a render, from src/game/cards.ts: { id, region, kind: 'creature' | 'spell' | 'starter' }. */
export function allCards(root) {
  const src = fs.readFileSync(path.join(root, 'src/game/cards.ts'), 'utf8');
  return [
    ...[...src.matchAll(/cr\('(\w+)', '(\w+)'/g)].map((m) => ({ kind: 'creature', region: m[1], id: m[2] })),
    ...[...src.matchAll(/sp\('(\w+)', '(\w+)'/g)].map((m) => ({ kind: 'spell', region: m[1], id: m[2] })),
    ...[...src.matchAll(/starter\('(\w+)'/g)].map((m) => ({ kind: 'starter', region: 'Basics', id: m[1] })),
  ];
}
/**
 * The untouched renders of every card sharing a frame with this kind and region (for groupMask). Only printed cards
 * have one: cards made since (the Legendaries, Storm Surge) are built on a template and must not teach the mask.
 */
export function groupRenders(root, kind, region) {
  const proto = path.join(root, '..', 'Prototype');
  return allCards(root).filter((c) => c.kind === kind && c.region === region)
    .map((c) => path.join(proto, '_original', c.region, `${c.id}.png`))
    .filter((f) => fs.existsSync(f));
}

/** Where a remastered illustration for a card lives (216×184), if one has been made. */
export const remasteredArt = (root, region, id) => path.join(root, '..', 'CardAssets', 'Remastered', region, `${id}.png`);

/**
 * The illustration's exact shape for a group of cards that share a frame (same kind and region): pixels of the art
 * window that differ between the cards are illustration; pixels identical on all of them are frame. The largest
 * connected patch of differing pixels (with its holes filled) is the illustration; small patches like the soul
 * numbers are left alone. `renders` are the untouched card files of the group.
 */
const maskCache = new Map();
export async function groupMask(kind, renders) {
  const key = `${kind}:${renders.join('|')}`;
  if (maskCache.has(key)) return maskCache.get(key);
  const W = ART_WINDOW.w, H = ART_WINDOW.h, { left, top } = ART_WINDOW[kind];
  const crops = await Promise.all(renders.map((f) => sharp(f).extract({ left, top, width: W, height: H }).removeAlpha().raw().toBuffer()));
  const differs = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) {
    const i = p * 3;
    for (let k = 1; k < crops.length && !differs[p]; k++) {
      const d = Math.abs(crops[k][i] - crops[0][i]) + Math.abs(crops[k][i + 1] - crops[0][i + 1]) + Math.abs(crops[k][i + 2] - crops[0][i + 2]);
      if (d > 24) differs[p] = 1;
    }
  }
  // Largest connected patch of differing pixels.
  const label = new Int32Array(W * H).fill(-1);
  let best = -1, bestSize = 0;
  for (let p = 0; p < W * H; p++) {
    if (!differs[p] || label[p] >= 0) continue;
    const stack = [p]; label[p] = p; let size = 0;
    while (stack.length) {
      const q = stack.pop(); size++;
      const x = q % W, y = (q / W) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const n = ny * W + nx;
        if (differs[n] && label[n] < 0) { label[n] = p; stack.push(n); }
      }
    }
    if (size > bestSize) { bestSize = size; best = p; }
  }
  // Fill holes: anything not reachable from the window's edge without crossing the patch belongs to it.
  const outside = new Uint8Array(W * H);
  const stack = [];
  for (let x = 0; x < W; x++) stack.push(x, (H - 1) * W + x);
  for (let y = 0; y < H; y++) stack.push(y * W, y * W + W - 1);
  while (stack.length) {
    const q = stack.pop();
    if (outside[q] || label[q] === best) continue;
    outside[q] = 1;
    const x = q % W, y = (q / W) | 0;
    if (x + 1 < W) stack.push(q + 1); if (x > 0) stack.push(q - 1); if (y + 1 < H) stack.push(q + W); if (y > 0) stack.push(q - W);
  }
  const mask = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) mask[p] = outside[p] ? 0 : 1;
  maskCache.set(key, mask);
  return mask;
}

/** Replace the illustration on a render (in place) with the remastered art, keeping the frame on top. */
export async function applyRemaster(img, file, kind, mask) {
  if (!fs.existsSync(file)) return false;
  const W = ART_WINDOW.w, H = ART_WINDOW.h, { left, top } = ART_WINDOW[kind];
  const art = await sharp(file).resize(W, H, { kernel: 'nearest' }).ensureAlpha().raw().toBuffer();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!mask[y * W + x]) continue;
    const a = (y * W + x) * 4, i = ((top + y) * img.W + left + x) * 4;
    img.data[i] = art[a]; img.data[i + 1] = art[a + 1]; img.data[i + 2] = art[a + 2];
  }
  return true;
}

/** Box around the Soul Value digit in the purple badge at the top of a 750×1050 creature render. */
const SOUL = { x0: 330, x1: 420, y0: 42, y1: 102 };
const isDigit = (r, g, b) => r > 200 && g > 170 && b > 200; // the badge's light-pink numeral

/**
 * The printed Soul Value faces the other player on the physical cards (upside down). For the video game it should read
 * the right way up: rotate just the digit's pixels 180° about their own centre, leaving the badge untouched.
 * `img` is { data: RGBA Buffer, W, H }; it is modified in place.
 */
export function flipSoulDigit(img) {
  const at = (x, y) => (y * img.W + x) * 4;
  const pts = [];
  const bg = new Map();
  for (let y = SOUL.y0; y < SOUL.y1; y++) for (let x = SOUL.x0; x < SOUL.x1; x++) {
    const i = at(x, y);
    const [r, g, b] = [img.data[i], img.data[i + 1], img.data[i + 2]];
    if (isDigit(r, g, b)) pts.push({ x, y, c: [r, g, b] });
    else { const k = `${r},${g},${b}`; bg.set(k, (bg.get(k) ?? 0) + 1); }
  }
  if (pts.length < 6) return false;
  const fill = [...bg].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const [bx0, bx1, by0, by1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const cx = bx0 + bx1, cy = by0 + by1; // twice the centre
  // The numeral's blended edge pixels belong to it too: take everything around it that isn't plain badge colour.
  const glyph = [];
  for (let y = by0 - 2; y <= by1 + 2; y++) for (let x = bx0 - 2; x <= bx1 + 2; x++) {
    const i = at(x, y);
    const c = [img.data[i], img.data[i + 1], img.data[i + 2]];
    if (Math.abs(c[0] - fill[0]) + Math.abs(c[1] - fill[1]) + Math.abs(c[2] - fill[2]) > 12) glyph.push({ x, y, c });
  }
  pts.length = 0;
  pts.push(...glyph);
  for (const p of pts) { const i = at(p.x, p.y); img.data[i] = fill[0]; img.data[i + 1] = fill[1]; img.data[i + 2] = fill[2]; }
  for (const p of pts) {
    const i = at(cx - p.x, cy - p.y);
    img.data[i] = p.c[0]; img.data[i + 1] = p.c[1]; img.data[i + 2] = p.c[2];
  }
  return true;
}
