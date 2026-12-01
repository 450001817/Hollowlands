// Builds the "Hollow Lo-fi" pixel font by reading the rules text printed on the card renders in ../Prototype.
// For each card it finds the text lines and glyphs in the text box, lines them up with the card's known text
// (from src/game/cards.ts), samples every glyph back onto its pixel grid, and votes on the most common shape
// per character. The result is written as a TrueType font with one square contour per pixel.
//
//   node scripts/build-font.mjs            -> public/fonts/HollowLofi.otf (+ scripts/out/glyphs.txt report)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import opentype from 'opentype.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const protoDir = path.resolve(root, '../Prototype');

// ---------- 1. card texts from cards.ts ----------
const src = fs.readFileSync(path.join(root, 'src/game/cards.ts'), 'utf8');
const str = String.raw`(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")`;
const cards = [];
for (const m of src.matchAll(new RegExp(String.raw`\b(cr|sp)\('(\w+)', '(\w+)', ${str}, [\d.]+,(?: [\d.]+,)? ${str}`, 'g'))) {
  cards.push({ kind: m[1] === 'cr' ? 'creature' : 'spell', region: m[2], id: m[3], text: (m[6] ?? m[7]).replace(/\\(.)/g, '$1') });
}
for (const m of src.matchAll(new RegExp(String.raw`\bstarter\('(\w+)', ${str}, \d+, ${str}`, 'g'))) {
  cards.push({ kind: 'creature', region: 'Basics', id: m[1], text: (m[4] ?? m[5]).replace(/\\(.)/g, '$1') });
}

// Bold keyword words (drawn in a heavier face) are skipped when collecting glyphs.
const BOLD = new Set(['horde', 'rush', 'nimble', 'stealth', 'allure', 'nullify', 'canabalize', 'canibalize']);
const isBold = (w) => BOLD.has(w.toLowerCase().replace(/[^a-z]/g, ''));

// ---------- 2. image helpers ----------
async function loadInk(file, box) {
  const { data, info } = await sharp(file).extract(box).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, C = info.channels;
  const ink = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = data[i * C], g = data[i * C + 1], b = data[i * C + 2];
    ink[i] = (r + g + b) / 3 < 110 ? 1 : 0;
  }
  return { ink, W, H };
}
const runs = (arr) => { const out = []; let s = -1; arr.forEach((v, i) => { if (v && s < 0) s = i; if (!v && s >= 0) { out.push([s, i - 1]); s = -1; } }); if (s >= 0) out.push([s, arr.length - 1]); return out; };

/** Size of one font pixel in screen pixels: the most common short ink run. */
function pixelScale({ ink, W, H }) {
  const hist = new Map();
  const add = (n) => { if (n >= 2 && n <= 9) hist.set(n, (hist.get(n) ?? 0) + 1); };
  for (let y = 0; y < H; y++) { let n = 0; for (let x = 0; x < W; x++) { if (ink[y * W + x]) n++; else { add(n); n = 0; } } add(n); }
  for (let x = 0; x < W; x++) { let n = 0; for (let y = 0; y < H; y++) { if (ink[y * W + x]) n++; else { add(n); n = 0; } } add(n); }
  let best = 0, bestN = 0;
  for (const [n, c] of hist) if (c > best) { best = c; bestN = n; }
  // average neighbouring run lengths to handle non-integer scaling (e.g. 4.6 -> runs of 4 and 5)
  const a = hist.get(bestN - 1) ?? 0, b = hist.get(bestN) ?? 0, c = hist.get(bestN + 1) ?? 0;
  return ((bestN - 1) * a + bestN * b + (bestN + 1) * c) / (a + b + c);
}

function segment(img, s) {
  const { ink, W, H } = img;
  const rowInk = Array.from({ length: H }, (_, y) => { let n = 0; for (let x = 0; x < W; x++) n += ink[y * W + x]; return n; });
  let bands = runs(rowInk.map((n) => n > 0));
  // merge thin bands (i-dots, accents) into the following/previous band
  const merged = [];
  for (const b of bands) {
    const last = merged[merged.length - 1];
    if (last && (b[0] - last[1] < s * 1.6) && ((b[1] - b[0]) < s * 2.5 || (last[1] - last[0]) < s * 2.5)) last[1] = b[1];
    else merged.push([...b]);
  }
  bands = merged.filter((b) => b[1] - b[0] >= s * 3);
  return bands.map(([y0, y1]) => {
    const colInk = Array.from({ length: W }, (_, x) => { for (let y = y0; y <= y1; y++) if (ink[y * W + x]) return true; return false; });
    // Diagonal joins (r, y, v, w, k…) leave a 1–2px gap after scaling, and the two pieces never ink the same row
    // where they face each other. Real letter gaps are ≥3px. Merge only the former.
    const inkAt = (x, y) => ink[y * W + x];
    const facingOverlap = (xl, xr) => { for (let y = y0; y <= y1; y++) if (inkAt(xl, y) && inkAt(xr, y)) return true; return false; };
    const cols = [];
    for (const r of runs(colInk)) {
      const last = cols[cols.length - 1];
      if (last && r[0] - last[1] - 1 < s * 0.55 && !facingOverlap(last[1], r[0])) last[1] = r[1]; else cols.push([...r]);
    }
    const glyphs = cols.map(([x0, x1]) => {
      let top = Infinity, bot = -1;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (ink[y * W + x]) { top = Math.min(top, y); bot = Math.max(bot, y); }
      return { x0, x1, top, bot };
    });
    // words: split where the gap is clearly wider than letter spacing
    const words = [];
    glyphs.forEach((g, i) => {
      if (!i || g.x0 - glyphs[i - 1].x1 - 1 > s * 2.2) words.push([]);
      words[words.length - 1].push(g);
    });
    // baseline = most common glyph bottom
    const bots = new Map(); glyphs.forEach((g) => bots.set(g.bot, (bots.get(g.bot) ?? 0) + 1));
    let baseline = 0, bc = 0; for (const [b, c] of bots) if (c > bc || (c === bc && b > baseline)) { bc = c; baseline = b; }
    return { y0, y1, words, baseline: baseline + 1 };
  });
}

function sampleGlyph(img, s, g, baseline) {
  const { ink, W } = img;
  const w = Math.max(1, Math.round((g.x1 - g.x0 + 1) / s));
  const sx = (g.x1 - g.x0 + 1) / w;
  const above = Math.round((baseline - g.top) / s);
  const below = Math.round((g.bot + 1 - baseline) / s);
  const rows = [];
  for (let j = above - 1; j >= -below; j--) {
    let row = '';
    const y = Math.round(baseline - (j + 0.5) * s);
    for (let i = 0; i < w; i++) {
      const x = Math.round(g.x0 + (i + 0.5) * sx);
      row += ink[y * W + Math.min(x, g.x1)] ? '#' : '.';
    }
    rows.push(row);
  }
  return { w, above, below, rows };
}

// ---------- 3. collect glyph votes ----------
const votes = new Map(); // char -> Map(key -> {count, glyph})
const spaceGaps = [];
const report = [];
const mism = [];
let used = 0;
for (const card of cards) {
  const file = path.join(protoDir, card.region, `${card.id}.png`);
  if (!fs.existsSync(file)) { report.push(`${card.id}: no image`); continue; }
  const box = card.kind === 'spell' ? { left: 100, top: 612, width: 550, height: 296 } : { left: 100, top: 672, width: 550, height: 236 };
  const img = await loadInk(file, box);
  const s = pixelScale(img);
  const lines = segment(img, s);
  const imgWords = lines.flatMap((l) => l.words.map((w) => ({ glyphs: w, line: l })));
  const textWords = card.text.split(/\s+/).filter(Boolean);
  if (imgWords.length !== textWords.length) { report.push(`${card.id}: words ${imgWords.length} vs ${textWords.length} (scale ${s.toFixed(2)})`); continue; }
  used++;
  let ok = 0, bad = 0;
  textWords.forEach((tw, k) => {
    const iw = imgWords[k];
    if (isBold(tw)) return;
    const chars = [...tw];
    if (chars.length !== iw.glyphs.length) { bad++; mism.push(`${tw}:${iw.glyphs.length}`); return; }
    ok++;
    chars.forEach((ch, i) => {
      const gl = sampleGlyph(img, s, iw.glyphs[i], iw.line.baseline);
      const key = `${gl.above}|${gl.rows.join('/')}`;
      if (!votes.has(ch)) votes.set(ch, new Map());
      const m = votes.get(ch);
      if (!m.has(key)) m.set(key, { count: 0, glyph: gl });
      m.get(key).count++;
    });
  });
  for (const l of lines) for (let k = 1; k < l.words.length; k++) {
    const a = l.words[k - 1], b = l.words[k];
    spaceGaps.push((b[0].x0 - a[a.length - 1].x1 - 1) / s);
  }
  report.push(`${card.id}: ok words ${ok}, mismatched ${bad} (scale ${s.toFixed(2)})`);
}

const glyphs = new Map();
for (const [ch, m] of votes) {
  const best = [...m.values()].sort((a, b) => b.count - a.count)[0];
  const total = [...m.values()].reduce((a, v) => a + v.count, 0);
  glyphs.set(ch, { ...best.glyph, votes: best.count, total });
}
spaceGaps.sort((a, b) => a - b);
const spaceW = Math.max(2, Math.round(spaceGaps[Math.floor(spaceGaps.length / 2)] ?? 3));

// ---------- 4. write a report ----------
fs.mkdirSync(path.join(here, 'out'), { recursive: true });
const chars = [...glyphs.keys()].sort();
let txt = `cards used ${used}/${cards.length}; space width ${spaceW}\nchars (${chars.length}): ${chars.join('')}\n\n`;
for (const ch of chars) {
  const g = glyphs.get(ch);
  txt += `'${ch}' w${g.w} above${g.above} below${g.below} votes ${g.votes}/${g.total}\n${g.rows.join('\n')}\n\n`;
}
txt += report.join('\n') + `\n\nMismatched words (text:glyphs found): ${mism.join(' ')}\n`;
fs.writeFileSync(path.join(here, 'out/glyphs.txt'), txt);
fs.writeFileSync(path.join(here, 'out/glyphs.json'), JSON.stringify({ spaceW, glyphs: Object.fromEntries(glyphs) }, null, 1));
console.log(`cards used ${used}/${cards.length}, ${chars.length} glyphs: ${chars.join('')}`);

// ---------- 5. build the font ----------
const extra = fs.existsSync(path.join(here, 'extra-glyphs.json')) ? JSON.parse(fs.readFileSync(path.join(here, 'extra-glyphs.json'), 'utf8')) : {};
// Hand-drawn glyphs for characters that never appear on a card ("force" replaces a poorly captured one).
for (const [ch, g] of Object.entries(extra)) if (!glyphs.has(ch) || g.force) glyphs.set(ch, { ...g, w: g.rows[0].length });

const U = 100; // font units per pixel
const ascentPx = Math.max(...[...glyphs.values()].map((g) => g.above));
const descentPx = Math.max(...[...glyphs.values()].map((g) => g.below));
const emPx = ascentPx + descentPx + 1;
const toPath = (g) => {
  const p = new opentype.Path();
  g.rows.forEach((row, r) => {
    const yTop = (g.above - r) * U;
    [...row].forEach((c, x) => {
      if (c !== '#') return;
      // one square per pixel, counter-clockwise (CFF outer contour)
      const x0 = x * U, x1 = x0 + U, yb = yTop - U;
      p.moveTo(x0, yb); p.lineTo(x1, yb); p.lineTo(x1, yTop); p.lineTo(x0, yTop); p.close();
    });
  });
  return p;
};
const notdef = new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 4 * U, path: new opentype.Path() });
const fontGlyphs = [notdef, new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: spaceW * U, path: new opentype.Path() })];
for (const [ch, g] of glyphs) {
  fontGlyphs.push(new opentype.Glyph({ name: `u${ch.codePointAt(0).toString(16).padStart(4, '0')}`, unicode: ch.codePointAt(0), advanceWidth: (g.w + 1) * U, path: toPath(g) }));
}
const font = new opentype.Font({
  familyName: 'Hollow Lofi', styleName: 'Regular', unitsPerEm: ascentPx * U, ascender: (ascentPx + 1) * U, descender: -descentPx * U, glyphs: fontGlyphs,
});
fs.mkdirSync(path.join(root, 'src/assets/fonts'), { recursive: true });
fs.writeFileSync(path.join(root, 'src/assets/fonts/HollowLofi.otf'), Buffer.from(font.toArrayBuffer()));
console.log(`wrote src/assets/fonts/HollowLofi.otf (em ${emPx}px: ascent ${ascentPx}, descent ${descentPx}; crisp at multiples of ${ascentPx}px)`);
