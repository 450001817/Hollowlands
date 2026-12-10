// Printing new names and numbers on card renders, in the cards' own lettering:
//   - name banners: the banner font is traced from every untouched render (its name is known from cards.ts),
//     then names are re-set in font pixels, shrinking the font pixel only when a long name needs it;
//   - number badges (Power / spell cost at the bottom, Soul Value at the top): digits are lifted from cards that
//     already print them and composed (two-digit numbers follow the printed "10" / "12" layout).
// Images are { data: RGBA Buffer, W, H }, modified in place.
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { allCards } from './card-art.mjs';

const luma = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
async function load(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, W: info.width, H: info.height };
}
const original = (proto, c) => [path.join(proto, '_original', c.region, `${c.id}.png`), path.join(proto, c.region, `${c.id}.png`)].find((f) => fs.existsSync(f));

// ---------------------------------------------------------------- name banners
/** Where the name sits: the banner's lettering zone (inside its border) by card kind. */
export const BANNER = {
  // p0..p1: the plain paper rows the letters stand on (above and below are shaded bands the descenders reach into).
  creature: { x0: 102, x1: 648, y0: 606, y1: 650, p0: 612, p1: 643 },
  spell: { x0: 140, x1: 606, y0: 44, y1: 90, p0: 50, p1: 82 },
};
BANNER.starter = BANNER.creature;
/** One font pixel of the banner lettering, in screen pixels (the cards are drawn 5.5×, the banner font at 2/3 of that). */
export const BANNER_UNIT = 11 / 3;
const INK = 70;
/** Lettering, anti-aliased edges included (strokes of one letter often meet only through them) — on the paper rows. */
const inkAt = (img, Z, x, y) => luma(img.data, (y * img.W + x) * 4) < (y >= Z.p0 && y < Z.p1 ? 200 : INK);

function bannerInk(img, Z) {
  const cols = [];
  for (let x = Z.x0; x < Z.x1; x++) {
    let any = false;
    for (let y = Z.y0; y < Z.y1 && !any; y++) if (inkAt(img, Z, x, y)) any = true;
    cols.push(any);
  }
  return cols;
}

/** Traces the banner font: { glyphs: { ch: { rows: string[], above: number } }, space, gap, base: {kind: y} }. */
export async function traceBannerFont(root) {
  const proto = path.join(root, '..', 'Prototype');
  const src = fs.readFileSync(path.join(root, 'src/game/cards.ts'), 'utf8');
  const names = new Map([...src.matchAll(/(?:cr|sp)\('\w+', '(\w+)', '([^']+)'/g)].map((m) => [m[1], m[2]]));
  for (const m of src.matchAll(/starter\('(\w+)', '([^']+)'/g)) names.set(m[1], m[2]);
  const votes = new Map(), spaces = [], gaps = [], bases = { creature: [], spell: [], starter: [] };
  const u = BANNER_UNIT;
  for (const c of allCards(root)) {
    const file = path.join(proto, '_original', c.region, `${c.id}.png`);
    if (!fs.existsSync(file) || !names.has(c.id)) continue;
    // Renamed cards keep their old banner (Waterhorse prints "Waterhorse", not "Kelpie").
    const name = c.id === 'Waterhorse' ? 'Waterhorse' : names.get(c.id);
    const img = await load(file), Z = BANNER[c.kind];
    const cols = bannerInk(img, Z);
    const groups = [];
    for (let x = 0; x < cols.length; x++) {
      if (!cols[x]) continue;
      const g = { x0: x, x1: x };
      while (x + 1 < cols.length && cols[x + 1]) g.x1 = ++x;
      groups.push(g);
    }
    const chars = [...name.replace(/\s+/g, '')];
    if (groups.length !== chars.length) continue; // letters touching, or a stray mark: skip this card
    // Vertical extent of each glyph, and the line's baseline (the most common bottom).
    for (const g of groups) {
      g.y0 = Infinity; g.y1 = -1;
      for (let y = Z.y0; y < Z.y1; y++) for (let x = g.x0; x <= g.x1; x++) if (inkAt(img, Z, Z.x0 + x, y) && luma(img.data, (y * img.W + Z.x0 + x) * 4) < INK) { g.y0 = Math.min(g.y0, y); g.y1 = Math.max(g.y1, y); }
    }
    const bottoms = new Map();
    for (const g of groups) bottoms.set(g.y1, (bottoms.get(g.y1) ?? 0) + 1);
    const base = +[...bottoms].sort((a, b) => b[1] - a[1])[0][0] + 1; // first row below the letters
    bases[c.kind].push(base);
    // Word gaps vs letter gaps.
    let ci = 0;
    const words = name.split(/\s+/);
    const breaks = new Set();
    for (const w of words.slice(0, -1)) { ci += w.length; breaks.add(ci - 1); }
    groups.forEach((g, k) => {
      if (k + 1 >= groups.length) return;
      const gap = (groups[k + 1].x0 - g.x1 - 1) / u;
      (breaks.has(k) ? spaces : gaps).push(gap);
    });
    groups.forEach((g, k) => {
      const wu = Math.max(1, Math.round((g.x1 - g.x0 + 1) / u));
      const above = Math.round((base - g.y0) / u), below = Math.round((g.y1 + 1 - base) / u);
      const rows = [];
      for (let r = 0; r < above + Math.max(0, below); r++) {
        const y = Math.floor(base - (above - r - 0.5) * u);
        let row = '';
        for (let q = 0; q < wu; q++) {
          const x = Math.floor(Z.x0 + g.x0 + (q + 0.5) * ((g.x1 - g.x0 + 1) / wu));
          row += luma(img.data, (y * img.W + x) * 4) < INK ? '#' : '.';
        }
        rows.push(row);
      }
      const key = JSON.stringify({ rows, above });
      const ch = chars[k];
      if (!votes.has(ch)) votes.set(ch, new Map());
      votes.get(ch).set(key, (votes.get(ch).get(key) ?? 0) + 1);
    });
  }
  const glyphs = {};
  for (const [ch, m] of votes) glyphs[ch] = JSON.parse([...m].sort((a, b) => b[1] - a[1])[0][0]);
  // No printed name has a comma: a two-pixel-wide comma sitting on the baseline with a tail below.
  glyphs[','] ??= { rows: ['##', '##', '.#', '#.'], above: 2 };
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  return { glyphs, space: Math.round(med(spaces)), gap: Math.round(med(gaps)), base: Object.fromEntries(Object.entries(bases).filter(([, v]) => v.length).map(([k, v]) => [k, med(v)])) };
}

/** Clears the banner's lettering zone and sets `name` in the banner font, centred; a long name gets a smaller font pixel. */
export function printBanner(img, kind, name, font) {
  const Z = BANNER[kind];
  // Ink colour: what the old lettering used.
  const inkM = new Map();
  for (let y = Z.y0; y < Z.y1; y++) for (let x = Z.x0; x < Z.x1; x++) {
    const i = (y * img.W + x) * 4;
    if (luma(img.data, i) >= INK) continue;
    const k = `${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`;
    inkM.set(k, (inkM.get(k) ?? 0) + 1);
  }
  const ink = [...inkM].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  // Clear the old name: every row back to its own background (the paper, or a shaded band), its most common colour.
  for (let y = Z.y0; y < Z.y1; y++) {
    const m = new Map();
    for (let x = Z.x0; x < Z.x1; x++) { const i = (y * img.W + x) * 4; const k = `${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`; m.set(k, (m.get(k) ?? 0) + 1); }
    const bg = [...m].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
    for (let x = Z.x0; x < Z.x1; x++) { const i = (y * img.W + x) * 4; img.data[i] = bg[0]; img.data[i + 1] = bg[1]; img.data[i + 2] = bg[2]; }
  }
  const words = name.split(/\s+/);
  for (const ch of name.replace(/\s+/g, '')) if (!font.glyphs[ch]) throw new Error(`banner font has no "${ch}" (for ${name})`);
  const widthU = words.reduce((a, w) => a + [...w].reduce((b, ch) => b + font.glyphs[ch].rows[0].length, 0) + (w.length - 1) * font.gap, 0) + (words.length - 1) * font.space;
  const room = Z.x1 - Z.x0 - 16;
  const u = Math.min(BANNER_UNIT, room / widthU);
  // Keep the letters' vertical centre where the printed names have it.
  const capU = font.glyphs.T?.above ?? 7;
  const mid = font.base[kind] - (capU * BANNER_UNIT) / 2;
  const base = mid + (capU * u) / 2;
  let x = Z.x0 + (Z.x1 - Z.x0 - widthU * u) / 2;
  words.forEach((w, wi) => {
    if (wi) x += font.space * u;
    [...w].forEach((ch, k) => {
      if (k) x += font.gap * u;
      const g = font.glyphs[ch];
      g.rows.forEach((row, r) => [...row].forEach((c, q) => {
        if (c !== '#') return;
        const X0 = Math.round(x + q * u), X1 = Math.round(x + (q + 1) * u);
        const Y0 = Math.round(base - (g.above - r) * u), Y1 = Math.round(base - (g.above - r - 1) * u);
        for (let yy = Y0; yy < Y1; yy++) for (let xx = X0; xx < X1; xx++) {
          const i = (yy * img.W + xx) * 4;
          img.data[i] = ink[0]; img.data[i + 1] = ink[1]; img.data[i + 2] = ink[2];
        }
      }));
      x += g.rows[0].length * u;
    });
  });
}

// ---------------------------------------------------------------- number badges
/** Where a badge's numeral may be, on a 750×1050 render. */
export const DIGIT_BOX = { bottom: { x0: 312, x1: 440, y0: 928, y1: 1012 }, soul: { x0: 330, x1: 420, y0: 42, y1: 102 } };
/** The numerals' light pink (Power/cost 250,197,198; Soul 245,211,229) — not the badges' whiter highlights (253,231,231). */
const NUMERAL = { bottom: [250, 197, 198], soul: [245, 211, 229] };
const near = (d, i, c) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < 30;

/** The numeral in a badge: its pixels (absolute positions, colours), bounding box, and the badge's fill colour. */
function readNumeral(img, which) {
  const B = DIGIT_BOX[which];
  const pts = [], bg = new Map();
  for (let y = B.y0; y < B.y1; y++) for (let x = B.x0; x < B.x1; x++) {
    const i = (y * img.W + x) * 4;
    if (near(img.data, i, NUMERAL[which])) pts.push([x, y]);
    else { const k = `${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`; bg.set(k, (bg.get(k) ?? 0) + 1); }
  }
  if (pts.length < 6) return null;
  const fill = [...bg].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  // The outline is a whole font pixel (5–6 screen px) round the pink.
  const box = { x0: Math.min(...xs) - 7, x1: Math.max(...xs) + 7, y0: Math.min(...ys) - 7, y1: Math.max(...ys) + 7 };
  const px = [], all = [];
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const i = (y * img.W + x) * 4;
    const c = [img.data[i], img.data[i + 1], img.data[i + 2]];
    if (Math.abs(c[0] - fill[0]) + Math.abs(c[1] - fill[1]) + Math.abs(c[2] - fill[2]) > 12) all.push({ x, y });
    // The numeral is its pink and its dark outline; the badge's own shading around it stays behind.
    const grey = Math.max(...c) - Math.min(...c) < 30; // the outline and its soft edge are near-black or grey, never badge-coloured
    if (near(img.data, i, NUMERAL[which]) || luma(img.data, i) < 50 || (grey && luma(img.data, i) < 140)) px.push({ x, y, c });
  }
  return { px, all, box, fill };
}

/** Splits a numeral's pixels into its digits (separated by empty columns). */
function splitDigits(n) {
  const cols = new Set(n.px.map((p) => p.x));
  const runs = [];
  for (let x = n.box.x0; x <= n.box.x1; x++) {
    if (!cols.has(x)) continue;
    const r = { x0: x, x1: x };
    while (cols.has(x + 1)) r.x1 = ++x;
    runs.push(r);
  }
  return runs.map((r) => ({ ...r, px: n.px.filter((p) => p.x >= r.x0 && p.x <= r.x1) }));
}

/** Cards whose untouched render prints a given digit, for each badge (bottom: Power or cost; soul: upside down). */
const BOTTOM_DONOR = { 0: 'Bloodboil', 1: 'Battle', 2: 'CavernWarg', 3: 'Empower', 4: 'Djinn', 5: 'Drake', 6: 'Ablaze', 7: 'Meteor', 8: 'Fear', 9: 'Wrath' };
const TWO_DIGIT_LAYOUT = 'Grief'; // prints "10"
const SOUL_DONOR = { 0: 'Djinn', 1: 'Basilisk', 2: 'GoblinCultist', 3: 'FaeFairy', 4: 'HagoftheMurk', 5: 'FaeUnicorn', 6: 'SoulLilly' };

let digitCache = null;
async function digits(root) {
  if (digitCache) return digitCache;
  const proto = path.join(root, '..', 'Prototype');
  const cards = new Map(allCards(root).map((c) => [c.id, c]));
  const read = async (id, which) => readNumeral(await load(original(proto, cards.get(id))), which);
  const bottom = {}, soul = {};
  for (const [d, id] of Object.entries(BOTTOM_DONOR)) bottom[d] = await read(id, 'bottom');
  for (const [d, id] of Object.entries(SOUL_DONOR)) soul[d] = await read(id, 'soul');
  // A printed Soul Value is upside down, so an upside-down 6 is the 9 (and rotating is how the 9 is drawn).
  const six = soul[6], cx = six.box.x0 + six.box.x1, cy = six.box.y0 + six.box.y1;
  soul[9] = { ...six, px: six.px.map((p) => ({ ...p, x: cx - p.x, y: cy - p.y })) };
  const ten = splitDigits(await read(TWO_DIGIT_LAYOUT, 'bottom'));
  digitCache = { bottom, soul, two: { mid: (ten[0].x0 + ten[1].x1) / 2, gap: ten[1].x0 - ten[0].x1 - 1 } };
  return digitCache;
}

/** Prints `n` in a badge (0–99), replacing what was there. Soul Values go in upside down, as printed (flipSoulDigit turns them). */
export async function printNumber(root, img, which, n) {
  const D = await digits(root);
  const old = readNumeral(img, which);
  if (!old) throw new Error(`no numeral in the ${which} badge`);
  for (const p of old.all) { const i = (p.y * img.W + p.x) * 4; img.data[i] = old.fill[0]; img.data[i + 1] = old.fill[1]; img.data[i + 2] = old.fill[2]; }
  const lib = which === 'soul' ? D.soul : D.bottom;
  // Upside down, a Soul Value's digits also run right to left: once flipSoulDigit turns the badge, "10" reads 10.
  const ds = (which === 'soul' ? String(n).split('').reverse() : String(n).split('')).map((d) => { if (!lib[d]) throw new Error(`no ${which} donor for digit ${d}`); return lib[d]; });
  const put = (g, dx) => { for (const p of g.px) { const i = (p.y * img.W + p.x + dx) * 4; img.data[i] = p.c[0]; img.data[i + 1] = p.c[1]; img.data[i + 2] = p.c[2]; } };
  const ext = (g) => { const xs = g.px.map((p) => p.x); return [Math.min(...xs), Math.max(...xs)]; };
  if (ds.length === 1) {
    // Centre on the old numeral (the donor's own position can sit a pixel off on another frame).
    const [a, b] = ext(ds[0]), [oa, ob] = ext(old);
    put(ds[0], Math.round((oa + ob) / 2 - (a + b) / 2));
    return;
  }
  const [a0, a1] = ext(ds[0]), [b0, b1] = ext(ds[1]);
  const w = a1 - a0 + 1 + D.two.gap + b1 - b0 + 1;
  const left = Math.round(D.two.mid - w / 2);
  put(ds[0], left - a0);
  put(ds[1], left + (a1 - a0 + 1) + D.two.gap - b0);
}

// ---------------------------------------------------------------- Legendary frame
/** Pure frame on every render: the left and right borders beside the art (to learn the frame's own colours). */
const FRAME_SAMPLE = [{ x0: 14, x1: 50, y0: 150, y1: 900 }, { x0: 700, x1: 736, y0: 150, y1: 900 }, { x0: 14, x1: 736, y0: 10, y1: 22 }, { x0: 14, x1: 736, y0: 1030, y1: 1040 }, { x0: 14, x1: 56, y0: 10, y1: 1040 }, { x0: 694, x1: 736, y0: 10, y1: 1040 }];
/** A gold ramp by brightness: deep bronze in the shadows to pale gold in the lights. */
const GOLD = [[28, 16, 4], [92, 56, 12], [170, 112, 28], [226, 172, 60], [255, 226, 140], [255, 246, 210]];
function gold(l) {
  const t = Math.min(1, Math.max(0, l / 235)) * (GOLD.length - 1), k = Math.min(GOLD.length - 2, Math.floor(t)), f = t - k;
  return GOLD[k].map((v, j) => Math.round(v + (GOLD[k + 1][j] - v) * f));
}
/**
 * Gilds the card's frame (Legendaries). Frame = pixels identical on every untouched render sharing this frame
 * (`renders`: same kind and region) whose colour is one of the frame's own (sampled from its side borders), so the
 * banner, text box and badges keep theirs. Each is recoloured to gold by its brightness, scaled so that every
 * region's frame (dark brown to near-white) gilds to the same depth.
 */
export async function gildFrame(img, renders) {
  const crops = await Promise.all(renders.map((f) => sharp(f).ensureAlpha().raw().toBuffer()));
  const key = (i) => (img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2];
  const palette = new Set();
  let sum = 0, cnt = 0;
  for (const r of FRAME_SAMPLE) for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
    const i = (y * img.W + x) * 4;
    palette.add(key(i));
    const l = luma(img.data, i);
    if (l > 40) { sum += l; cnt++; } // the outlines don't count towards the frame's brightness
  }
  const scale = 120 / (sum / cnt);
  const n = img.W * img.H;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    if (!palette.has(key(i)) || img.data[i + 3] < 128 || luma(img.data, i) < 40) continue; // outlines stay black
    let same = true;
    for (let k = 1; k < crops.length && same; k++) {
      if (Math.abs(crops[k][i] - crops[0][i]) + Math.abs(crops[k][i + 1] - crops[0][i + 1]) + Math.abs(crops[k][i + 2] - crops[0][i + 2]) > 24) same = false;
    }
    if (!same) continue;
    const c = gold(luma(img.data, i) * scale);
    img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2];
  }
}
