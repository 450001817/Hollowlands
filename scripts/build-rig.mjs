// Builds the Soul Mage kit for the joint rig (src/rig/rig.ts) in public/rig, from PixelLab art in scripts/out/rig:
//   <sex> base   the bare, front-facing body (base-1.png, f-base.png)
//   edits        the base edited to wear a robe, hairstyle and/or face mark (one PixelLab edit can carry all three)
// Each edit is compared with its base: the pixels it changed are sorted into robe, hair and face layers by where they
// are and what colour they are. Skin and hair are stored as shade maps (grey 0/64/128/192/255) that src/ui/character.ts
// paints with the chosen skin and hair colours; everything else is kept as drawn. Writes public/rig/kit.json.
//   node scripts/build-rig.mjs
import fs from 'fs';
import sharp from 'sharp';

const SRC = 'scripts/out/rig', OUT = 'public/rig', N = 128;
const COUNTS = { robe: 7, hair: 7, face: 6 }; // hair 0 and face 0 are the base itself
/**
 * The edits, per body: what each one dresses. hairBottom: the lowest row its hair reaches (long hair falls past the
 * jaw; next to a grey robe, wisps are kept above the collar so the robe isn't taken for hair).
 */
const EDITS = {
  m: [
    { file: 'm-robe0-hair1-face1', robe: 0, face: 1 },
    { file: 'm-hair1', hair: 1, hairBottom: 31 },
    { file: 'm-robe1-hair2-face2', robe: 1, hair: 2, face: 2, hairBottom: 48 },
    { file: 'm-robe2-hair5', robe: 2, hair: 5 },
    { file: 'm-robe3-hair3-face3', robe: 3, hair: 3, face: 3 },
    { file: 'm-robe4-face4', robe: 4, face: 4 },
    { file: 'm-robe5-face5', robe: 5, face: 5 },
    { file: 'm-robe6', robe: 6 },
  ],
  f: [
    { file: 'f-robe0-hair1-face1', robe: 0, hair: 1, face: 1, hairBottom: 31 },
    { file: 'f-robe1-hair2-face2', robe: 1, hair: 2, face: 2, hairBottom: 48 },
    { file: 'f-robe2-hair5', robe: 2, hair: 5 },
    { file: 'f-robe3-hair3-face3', robe: 3, hair: 3, face: 3 },
    { file: 'f-robe4-face4', robe: 4, face: 4 },
    { file: 'f-robe5-face5', robe: 5, face: 5 },
    { file: 'f-robe6', robe: 6 },
  ],
};
const BASES = { m: 'base-1', f: 'f-base' };
/** The face (eyes, nose, mouth, forehead): face marks are taken from here, and never mistaken for hair. */
const FACE = { x0: 58, x1: 70, y0: 13, y1: 30 };
/** Without a face mark, only the face's middle is off limits to hair (a fringe can cover the forehead). */
const FACE_CORE = { x0: 58, x1: 70, y0: 18, y1: 30 };
/** Hair stops at the jaw unless an edit says otherwise. */
const HAIR_BOTTOM = 35;
/** Eye sockets and the hands, on the 128 grid: where soul fire is lit. */
const EYES = [[59, 20, 62, 22], [66, 20, 69, 22]];
// One box per hand, from below the sleeve cuff: the skin under the robe must not burn.
const HANDS = [[34, 74, 47, 88], [81, 74, 94, 88]];

const load = async (f) => (await sharp(`${SRC}/${f}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true })).data;
const info = (d, i) => {
  const r = d[i], g = d[i + 1], b = d[i + 2];
  return { r, g, b, lum: 0.3 * r + 0.59 * g + 0.11 * b, sat: Math.max(r, g, b) - Math.min(r, g, b) };
};
const inBox = (x, y, b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
/** Bare skin: grey and cool (cloth on these figures is warmer or coloured). */
const skinLike = (c) => c.sat < 14 && c.r - c.b < 7 && c.lum >= 40;
/** Hands and feet, where a redrawn edit's pale grey pixels are skin rather than robe. */
const handOrFoot = (x, y) => y >= 116 || (y >= 68 && y <= 90 && (x <= 47 || x >= 81));

/** Quantile thresholds splitting a set of luminances into 5 shades. */
const shadeCuts = (lums) => {
  const s = [...lums].sort((a, b) => a - b);
  return s.length ? [0.2, 0.4, 0.6, 0.8].map((q) => s[Math.floor(q * (s.length - 1))]) : [64, 128, 160, 200];
};
const shade = (lum, cuts) => [0, 64, 128, 192, 255][cuts.filter((c) => lum > c).length];

async function write(name, buf) {
  if (!buf.some((v, i) => i % 4 === 3 && v)) return undefined;
  await sharp(buf, { raw: { width: N, height: N, channels: 4 } }).png().toFile(`${OUT}/${name}.png`);
  return `${name}.png`;
}
const put = (buf, i, r, g, b) => { buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255; };

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const kit = { size: N, eyes: EYES, hands: HANDS };
const report = [];
for (const sex of ['m', 'f']) {
  const base = await load(BASES[sex]);
  // Base: skin (shade map, cut by the base's own skin tones) and the rest (loincloth, chest wrap, dark outline).
  const skinLums = [];
  for (let i = 0; i < base.length; i += 4) if (base[i + 3] > 40) { const c = info(base, i); if (skinLike(c)) skinLums.push(c.lum); }
  const cuts = shadeCuts(skinLums);
  const lo = Math.min(...skinLums), hi = Math.max(...skinLums);
  const bSkin = Buffer.alloc(N * N * 4), bRest = Buffer.alloc(N * N * 4);
  for (let i = 0; i < base.length; i += 4) {
    if (base[i + 3] <= 40) continue;
    const c = info(base, i);
    if (skinLike(c)) { const v = shade(c.lum, cuts); put(bSkin, i, v, v, v); } else put(bRest, i, c.r, c.g, c.b);
  }
  const k = {
    base: { skin: await write(`${sex}-base-skin`, bSkin), rest: await write(`${sex}-base-rest`, bRest) },
    robe: Array(COUNTS.robe).fill(null), hair: Array(COUNTS.hair).fill(null), face: Array(COUNTS.face).fill(null),
  };

  for (const e of EDITS[sex]) {
    const d = await load(e.file);
    const robe = Buffer.alloc(N * N * 4), fSkin = Buffer.alloc(N * N * 4), fRest = Buffer.alloc(N * N * 4);
    const hairPx = [], hanging = [];
    const hairBottom = e.hairBottom ?? HAIR_BOTTOM;
    for (let p = 0; p < N * N; p++) {
      const i = p * 4, x = p % N, y = Math.floor(p / N);
      if (d[i + 3] <= 40) continue;
      const c = info(d, i);
      const changed = base[i + 3] <= 40 || Math.abs(d[i] - base[i]) + Math.abs(d[i + 1] - base[i + 1]) + Math.abs(d[i + 2] - base[i + 2]) > 30;
      if (!changed) continue;
      // Face marks: everything the edit changed on the face.
      if (inBox(x, y, FACE)) {
        if (e.face !== undefined) {
          if (skinLike(c) && c.lum >= lo - 10 && c.lum <= hi + 10) { const v = shade(c.lum, cuts); put(fSkin, i, v, v, v); } else put(fRest, i, c.r, c.g, c.b);
          continue;
        }
        if (inBox(x, y, FACE_CORE)) continue; // a face the edit only redrew a little
      }
      const collar = y >= 30 && (c.sat >= 40 || c.lum < 40);
      const b = base[i + 3] > 40 ? info(base, i) : null;
      const isHair = e.hair !== undefined && y <= hairBottom && c.sat < 40 && !(collar && e.robe !== undefined) && x >= 46 && x <= 82
        && !(b && b.lum < 60 && c.lum < 60) // the head's own outline, redrawn a pixel off
        && !(b && skinLike(b) && c.lum > b.lum - 25) // skin, redrawn
        && !(x >= 58 && x <= 70 && y >= 27); // under the face: the chin and neck, redrawn
      if (isHair && y <= HAIR_BOTTOM) { hairPx.push([i, c.lum]); continue; }
      // Below the jaw only dark strands beside the face, kept later if they hang from hair above.
      if (isHair && c.lum < 120 && (x <= 59 || x >= 69)) { hanging.push([i, c.lum, x, y, c]); continue; }
      if (e.robe !== undefined && y >= 28) {
        if (handOrFoot(x, y) && c.sat < 30 && c.lum > 90) continue; // a redrawn hand or foot stays the base's
        put(robe, i, c.r, c.g, c.b);
      }
    }
    // Hanging strands, top down: a strand pixel needs hair right above it (or diagonally); the rest is robe texture.
    const hairAt = new Set(hairPx.map(([i]) => i / 4));
    for (const [i, l, x, y, c] of hanging.sort((a, b) => a[3] - b[3])) {
      if ([-1, 0, 1].some((dx) => hairAt.has((y - 1) * N + x + dx))) { hairPx.push([i, l]); hairAt.add(i / 4); }
      else if (e.robe !== undefined) put(robe, i, c.r, c.g, c.b);
    }
    if (e.robe !== undefined) k.robe[e.robe] = { rest: await write(`${sex}-robe-${e.robe}`, robe) };
    if (e.face !== undefined) k.face[e.face] = { skin: await write(`${sex}-face-${e.face}-skin`, fSkin), rest: await write(`${sex}-face-${e.face}-rest`, fRest) };
    if (e.hair !== undefined) {
      // Hair as a shade map, cut by its own tones. Dark pixels on or beside the body's outline are the head's outline
      // redrawn: they stay darkest in any hair colour (white hair must not draw a white ring round the skull).
      const outlineDark = (p) => [0, 1, -1, N, -N].some((o) => { const q = (p + o) * 4; return base[q + 3] > 40 && info(base, q).lum < 60; });
      const ring = (i, l) => l < 70 && outlineDark(i / 4);
      const hairCuts = shadeCuts(hairPx.filter(([i, l]) => !ring(i, l)).map(([, l]) => l));
      const hb = Buffer.alloc(N * N * 4);
      for (const [i, l] of hairPx) { const v = ring(i, l) ? 0 : shade(l, hairCuts); put(hb, i, v, v, v); }
      k.hair[e.hair] = { hair: await write(`${sex}-hair-${e.hair}`, hb) };
      report.push(`${sex} hair ${e.hair}: ${hairPx.length}px`);
    }
  }
  kit[sex] = k;
}
fs.writeFileSync(`${OUT}/kit.json`, JSON.stringify(kit, null, 1) + '\n');
console.log(`rig kit written: ${report.join(', ')}`);
