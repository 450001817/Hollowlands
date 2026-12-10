// Builds the character-creator kit in public/chars from the PixelLab bases and inpainted layers in scripts/out/chars.
// Each layer is split into `rest` (drawn as is) and shade maps for skin and hair (grey 0/64/128/192/255),
// which src/ui/character.ts paints with the chosen skin and hair colours.
//   node scripts/build-chars.mjs
import fs from 'fs';
import sharp from 'sharp';

const SRC = 'scripts/out/chars', OUT = 'public/chars', N = 128;
const COUNTS = { hair: 10, face: 9, robe: 10 }; // index 0 of hair and face is the base itself
/**
 * Robes whose cloth shares the skin's hues (burlap browns, tarnished gold trim): in these, a skin-coloured pixel is
 * skin only where bare skin can show past the robe (the neck, the arms in front of the sleeves, the shins below the
 * hem); anywhere else it is cloth, kept in its own colour rather than painted with the chosen skin.
 */
const CLOTH_LIKE_SKIN = new Set([7, 8, 9]);
/**
 * Robes drawn a pixel or two inside the body's outline (Tattered grey: its front edge and hem sit inside the thigh and
 * feet): the base would show past them as a sliver of leg, so below the neck those pixels take the nearest robe pixel.
 */
const COVER_BODY = new Set([0]);
function coverBody(data, base, fromRow) {
  const fill = [];
  for (let p = fromRow * N; p < N * N; p++) {
    if (!base[p * 4 + 3] || data[p * 4 + 3]) continue;
    const x = p % N, y = Math.floor(p / N);
    let best = -1, bd = Infinity;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const X = x + dx, Y = y + dy, d = dx * dx + dy * dy;
      if (X >= 0 && Y >= 0 && X < N && Y < N && d < bd && data[(Y * N + X) * 4 + 3]) { bd = d; best = (Y * N + X) * 4; }
    }
    if (best >= 0) fill.push([p * 4, best]);
  }
  for (const [i, j] of fill) data.copy(data, i, j, j + 4);
}
/** Hairstyles whose edits also nudged a few body pixels: only the hair itself (pieces of 15+ pixels) is kept. */
const HAIR_MASS_ONLY = new Set([7, 8, 9]);
/** Faces with marks in skin-like hues (a gold coin): only true skin hues are painted with the skin. */
const FACE_HUE_LIMIT = new Set([6, 7, 8]);
/** The 8-connected pieces of a set of pixel offsets (byte indices into an N×N RGBA buffer) of at least `min` pixels. */
function largePieces(idx, min) {
  const on = new Set(idx.map((i) => i / 4)), seen = new Set(), keep = [];
  for (const p0 of on) {
    if (seen.has(p0)) continue;
    const piece = [], stack = [p0];
    seen.add(p0);
    while (stack.length) {
      const p = stack.pop(), x = p % N, y = Math.floor(p / N);
      piece.push(p * 4);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const q = (y + dy) * N + x + dx;
        if (x + dx >= 0 && x + dx < N && on.has(q) && !seen.has(q)) { seen.add(q); stack.push(q); }
      }
    }
    if (piece.length >= min) keep.push(...piece);
  }
  return keep;
}
const BARE = {
  m: (x, y) => y <= 31 || (y <= 47 && x >= 75) || y >= 109,
  f: (x, y) => y <= 30 || (y <= 45 && x >= 74) || y >= 107,
};
/** Extra bare skin for one robe: the female Fallen priest's legs show through the slit at its front and a tear behind. */
const BARE_EXTRA = { 'f-8': (x, y) => (x <= 52 && y >= 88) || (x >= 74 && y >= 78) };
/**
 * Legs: the robes end at different heights on the striding legs, so from this row down a pixel is also skin when it is
 * one of the base's own skin colours exactly (the edits redrew bare legs in the base's palette, cloth in its own)
 * and joins, through skin, the bare shins at the bottom (SHINS_FROM): a cloth pixel that happens to match is cut off.
 */
const SHINS_FROM = { m: 112, f: 110 };
/** The same for the chest in a robe's neck opening: skin joined to the neck (NECK_TO), no lower than NECK_OPEN. */
const NECK_TO = { m: 31, f: 30 }, NECK_OPEN = { m: 46, f: 44 };
/** And the forearms: skin joined to the hands (HANDS), within the arms' reach in front of the body. */
const ARMS = { m: (x, y) => x >= 66 && y <= 54, f: (x, y) => x >= 65 && y <= 52 };
const inRect = (x, y, [x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const LEG_TOP = { m: 88, f: 86 };
/** The bases' skin never reaches this hue: anything yellower (tarnished gold) is cloth even where skin may show. */
const SKIN_HUE_MAX = 38;
const HEAD_BOTTOM = { m: 33, f: 32 }; // skin in a hair layer is kept only above this row (scalp, ears)
/** Where the casting hands are on each 128px base (the spell orb is drawn there). */
const HAND = { m: [99, 41], f: [98, 40] };
/** Eye sockets and hands on each 128px base, as [x0, y0, x1, y1] (inclusive): where soul fire is lit. */
const EYES = { m: [[69, 22, 73, 24], [76, 22, 78, 24]], f: [[67, 20, 72, 22], [75, 20, 77, 22]] };
const HANDS = { m: [80, 34, 101, 48], f: [80, 32, 100, 46] };
/** Empty pixels kept around the figure: room for the outline drawn at runtime. */
const MARGIN = 2;
/** Every layer written, cropped at the end to one box around the whole figure (so they still line up). */
const written = [];
let bx0 = N, by0 = N, bx1 = 0, by1 = 0;

const load = async (f) => (await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true })).data;
const rgb2hsv = (r, g, b) => {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn;
  let h = 0;
  if (d) { const R = r / 255, G = g / 255, B = b / 255; h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, mx ? d / mx : 0, mx];
};
/** Warm, moderately saturated, not too dark: the bases' skin. */
const isSkin = (d, i) => { const [h, s, v] = rgb2hsv(d[i], d[i + 1], d[i + 2]); return h >= 8 && h <= 52 && s >= 0.12 && s <= 0.7 && v >= 0.2; };
const lum = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
const differs = (a, b, i) => (a[i + 3] > 0) !== (b[i + 3] > 0) || Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24;
/** Four luminance cut points splitting these values into five equal groups. */
const cuts = (vals) => { const s = [...vals].sort((a, b) => a - b); return [0.2, 0.4, 0.6, 0.8].map((q) => s[Math.floor(q * (s.length - 1))] ?? 128); };
const level = (v, c) => c.filter((x) => v > x).length * 64 - (c.filter((x) => v > x).length === 4 ? 1 : 0);

async function write(name, buf) {
  if (!buf.some((v, i) => i % 4 === 3 && v)) return undefined;
  for (let p = 0; p < N * N; p++) {
    if (!buf[p * 4 + 3]) continue;
    const x = p % N, y = Math.floor(p / N);
    bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
  }
  written.push([name, buf]);
  return name;
}
const blank = () => Buffer.alloc(N * N * 4);
const put = (buf, i, r, g, b) => { buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255; };

fs.mkdirSync(`${OUT}/m`, { recursive: true });
fs.mkdirSync(`${OUT}/f`, { recursive: true });
const kit = { w: N, h: N };
for (const sex of ['m', 'f']) {
  const base = await load(`${SRC}/${sex}-base.png`);
  const skinPalette = new Set();
  for (let i = 0; i < base.length; i += 4) if (base[i + 3] && isSkin(base, i)) skinPalette.add((base[i] << 16) | (base[i + 1] << 8) | base[i + 2]);
  const inSkinPalette = (d, i) => { for (const c of skinPalette) if (Math.abs((c >> 16) - d[i]) + Math.abs(((c >> 8) & 255) - d[i + 1]) + Math.abs((c & 255) - d[i + 2]) <= 3) return true; return false; };
  const skinCuts = cuts(Array.from({ length: N * N }, (_, p) => p * 4).filter((i) => base[i + 3] && isSkin(base, i)).map((i) => lum(base, i)));
  const split = async (name, data, { onlyDiff, skinOk = () => true, hair = false, bare = null, massOnly = false, hueLimit = false }) => {
    const rest = blank(), skin = blank(), hairB = blank();
    // Holes (new robes): a pixel the edit left as it was, where its cloth happened to match the body, would show the
    // body (painted in the chosen skin) through the robe. One mostly surrounded by changed pixels is the robe's.
    const changed = new Uint8Array(N * N);
    for (let p = 0; p < N * N; p++) changed[p] = data[p * 4 + 3] && differs(data, base, p * 4) ? 1 : 0;
    if (bare) for (let pass = 0; pass < 3; pass++) {
      const add = [];
      for (let p = 0; p < N * N; p++) {
        if (changed[p] || !data[p * 4 + 3]) continue;
        const x = p % N, y = Math.floor(p / N);
        let n = 0, c = 0;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const X = x + dx, Y = y + dy;
          if (X < 0 || Y < 0 || X >= N || Y >= N || !data[(Y * N + X) * 4 + 3]) continue;
          n++; c += changed[Y * N + X];
        }
        if (n && c / n >= 0.6) add.push(p);
      }
      for (const p of add) changed[p] = 1;
    }
    // Leg skin (see LEG_TOP): skin pixels joined to the shins, through the base's palette or unchanged skin.
    const legs = new Uint8Array(N * N);
    if (bare) {
      const cand = (p) => { const i = p * 4, y = Math.floor(p / N); if ((y < LEG_TOP[sex] && y > NECK_OPEN[sex] && !ARMS[sex](p % N, y)) || !data[i + 3] || !isSkin(data, i)) return false;
        return !differs(data, base, i) || (inSkinPalette(data, i) && rgb2hsv(data[i], data[i + 1], data[i + 2])[0] < SKIN_HUE_MAX); };
      const stack = [];
      for (let p = 0; p < N * N; p++) { const y = Math.floor(p / N); if ((y >= SHINS_FROM[sex] || y <= NECK_TO[sex] || inRect(p % N, y, HANDS[sex])) && cand(p)) { legs[p] = 1; stack.push(p); } }
      while (stack.length) {
        const p = stack.pop(), x = p % N, y = Math.floor(p / N);
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const q = (y + dy) * N + x + dx;
          if (x + dx >= 0 && x + dx < N && y + dy < N && y + dy >= 0 && !legs[q] && cand(q)) { legs[q] = 1; stack.push(q); }
        }
      }
    }
    const hairIdx = [];
    for (let p = 0; p < N * N; p++) {
      const i = p * 4;
      if (!data[i + 3] || (onlyDiff && !changed[p])) continue;
      const y = Math.floor(p / N), bareHere = bare && (bare(p % N, y) || legs[p]);
      if (isSkin(data, i) && hueLimit && rgb2hsv(data[i], data[i + 1], data[i + 2])[0] >= SKIN_HUE_MAX) put(rest, i, data[i], data[i + 1], data[i + 2]);
      else if (isSkin(data, i) && bare && (!bareHere || rgb2hsv(data[i], data[i + 1], data[i + 2])[0] >= SKIN_HUE_MAX)) put(rest, i, data[i], data[i + 1], data[i + 2]);
      else if (isSkin(data, i)) { if (skinOk(p)) { const v = level(lum(data, i), skinCuts); put(skin, i, v, v, v); } }
      else if (hair) hairIdx.push(i);
      else put(rest, i, data[i], data[i + 1], data[i + 2]);
    }
    if (hair) { const kept = massOnly ? largePieces(hairIdx, 15) : hairIdx; const hc = cuts(kept.map((i) => lum(data, i))); for (const i of kept) { const v = level(lum(data, i), hc); put(hairB, i, v, v, v); } }
    const out = {};
    for (const [k, b] of [['rest', rest], ['skin', skin], ['hair', hairB]]) { const f = await write(`${sex}/${name}-${k}.png`, b); if (f) out[k] = f; }
    return out;
  };
  const sk = { base: await split('base', base, { onlyDiff: false }), hair: [null], face: [null], robe: [] };
  for (const part of ['hair', 'face', 'robe']) for (let n = part === 'robe' ? 0 : 1; n < COUNTS[part]; n++) {
    const file = `${SRC}/dl/${sex}-${part}-${n}.png`;
    if (!fs.existsSync(file)) { console.log('missing', file); sk[part].push(null); continue; }
    const data = await load(file);
    if (part === 'robe' && COVER_BODY.has(n)) coverBody(data, base, NECK_OPEN[sex]);
    sk[part].push(await split(`${part}-${n}`, data, {
      onlyDiff: true,
      hair: part === 'hair',
      skinOk: part === 'hair' ? (p) => Math.floor(p / N) <= HEAD_BOTTOM[sex] : () => true,
      bare: part === 'robe' && CLOTH_LIKE_SKIN.has(n) ? (x, y) => BARE[sex](x, y) || !!BARE_EXTRA[`${sex}-${n}`]?.(x, y) : null,
      massOnly: part === 'hair' && HAIR_MASS_ONLY.has(n),
      hueLimit: part === 'face' && FACE_HUE_LIMIT.has(n),
    }));
  }
  kit[sex] = sk;
}
// The sprite box is fixed (the game sizes every figure by it): a layer reaching past it is an error to fix in the art.
const crop = { left: 25, top: 0, width: 78, height: 128 };
const fits = bx0 - MARGIN >= crop.left && by0 - MARGIN >= crop.top && bx1 + MARGIN < crop.left + crop.width && by1 + MARGIN < crop.top + crop.height;
if (!fits) throw new Error(`a layer reaches past the sprite box (needs ${bx0 - MARGIN}..${bx1 + MARGIN} × ${by0 - MARGIN}..${by1 + MARGIN})`);
for (const d of ['m', 'f']) for (const old of fs.readdirSync(`${OUT}/${d}`)) fs.unlinkSync(`${OUT}/${d}/${old}`);
for (const [name, buf] of written) await sharp(buf, { raw: { width: N, height: N, channels: 4 } }).extract(crop).png().toFile(`${OUT}/${name}`);
kit.w = crop.width;
kit.h = crop.height;
kit.hand = Object.fromEntries(Object.entries(HAND).map(([k, [x, y]]) => [k, [+((100 * (x - crop.left)) / crop.width).toFixed(1), +((100 * (y - crop.top)) / crop.height).toFixed(1)]]));
const shift = ([x0, y0, x1, y1]) => [x0 - crop.left, y0 - crop.top, x1 - crop.left, y1 - crop.top];
kit.eyes = { m: EYES.m.map(shift), f: EYES.f.map(shift) };
kit.hands = { m: shift(HANDS.m), f: shift(HANDS.f) };
fs.writeFileSync(`${OUT}/kit.json`, JSON.stringify(kit, null, 1) + '\n');
console.log('crop', crop);
console.log('kit written:', fs.readdirSync(`${OUT}/m`).length + fs.readdirSync(`${OUT}/f`).length, 'layer files');
