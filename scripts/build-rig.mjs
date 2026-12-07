// Builds the Soul Mage kit for the joint rig (src/rig/rig.ts) in public/rig, from PixelLab art in scripts/out/rig:
//   <sex> base   the bare, front-facing body (base-1.png, f-base.png)
//   edits        the base edited to wear a robe, hairstyle and/or face mark (one PixelLab edit can carry all three)
// Each edit is compared with its base: the pixels it changed are sorted into robe, hair and face layers by where they
// are and what colour they are. Skin and hair are stored as shade maps (grey 0/64/128/192/255) that src/ui/character.ts
// paints with the chosen skin and hair colours; everything else is kept as drawn. Writes public/rig/kit.json.
//   node scripts/build-rig.mjs
import fs from 'fs';
import sharp from 'sharp';
import { drawFace, drawHair, headOf } from './rig-marks.mjs';

const SRC = 'scripts/out/rig', OUT = 'public/rig', N = 128;
const COUNTS = { robe: 7, hair: 7, face: 6 }; // hair 0 and face 0 are the base itself
/**
 * The edits, per body: what each one dresses. hairBottom: the lowest row its hair reaches (long hair falls past the
 * jaw; next to a grey robe, wisps are kept above the collar so the robe isn't taken for hair). bareSkin: the robe leaves
 * skin bare (shoulders), redrawn a shade off; skin-like pixels near the body's own skin tone stay skin, painted in the
 * chosen colour, instead of being kept as robe in the base's grey.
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
    { file: 'f-robe4-face4', robe: 4, face: 4, bareSkin: true },
    { file: 'f-robe5-face5', robe: 5, face: 5, bareSkin: true },
    { file: 'f-robe6', robe: 6 },
  ],
};
const BASES = { m: 'base-1', f: 'f-base' };
/**
 * Alternative hands the rig can switch to (open palms, fists, pointing): the base edited with only its hands changed,
 * arms where they were. Hands are bare skin, the same under every robe. (The male body's own open-hand edit drew a
 * malformed right hand; the bodies share a skeleton, so it uses the female open hands.)
 */
const HAND_FRAMES = {
  open: { m: 'f-hand-open', f: 'f-hand-open' },
  fist: { m: 'm-hand-fist', f: 'f-hand-fist' },
  point: { m: 'm-hand-point', f: 'f-hand-point' },
};
/** Where the hands (and the wrists, for the joint) are: the rig takes only the hand itself from these. */
const inHandBox = (x, y) => y >= 62 && y <= 96 && (x <= 52 || x >= 76);
/** The wrists (as in src/rig/rig.ts): a hand frame keeps only what is joined to them, never the thigh beside it. */
const WRISTS = [[39, 72], [88, 72]];
const ELBOWS = [[42, 57], [85, 57]];
/**
 * Where a hand frame's forearm runs, just above the wrist (rows 60–72), per side: the line through each row's middle,
 * fitted. The frames were drawn with the arms where the edit put them, up to 6 px off the body's; fitting this line
 * to the skeleton's forearm puts each hand on its wrist and in line with its arm.
 */
function forearmLine(keep, side) {
  const pts = [];
  for (let y = 60; y <= 72; y++) {
    let n = 0, sx = 0;
    for (let x = side ? 64 : 0; x < (side ? N : 64); x++) if (keep[y * N + x]) { n++; sx += x; }
    if (n) pts.push([y, sx / n]);
  }
  const my = pts.reduce((a, p) => a + p[0], 0) / pts.length, mx = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const slope = pts.reduce((a, p) => a + (p[0] - my) * (p[1] - mx), 0) / pts.reduce((a, p) => a + (p[0] - my) ** 2, 0);
  return { x72: mx + slope * (72 - my), angle: Math.atan(slope) * 180 / Math.PI };
}
/** Pixels of an image joined (side by side, not corner to corner) to a start point, within the hand boxes. */
function joined(d, starts) {
  const seen = new Uint8Array(N * N), stack = starts.map(([x, y]) => y * N + x);
  while (stack.length) {
    const q = stack.pop(), x = q % N, y = Math.floor(q / N);
    if (seen[q] || !inHandBox(x, y) || d[q * 4 + 3] <= 40) continue;
    seen[q] = 1;
    stack.push(q - 1, q + 1, q - N, q + N);
  }
  return seen;
}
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
    hands: {},
  };
  // Hand frames: skin (shaded by the base's own skin cuts, so they match it) and the rest (outline, nails).
  for (const [frame, src] of Object.entries(HAND_FRAMES)) {
    const d = await load(src[sex]);
    const hSkin = Buffer.alloc(N * N * 4), hRest = Buffer.alloc(N * N * 4);
    const keep = joined(d, WRISTS.flatMap(([x, y]) => [-4, -2, -1, 0, 1, 2, 4].flatMap((dx) => [-2, 0, 2].map((dy) => [x + dx, y + dy]))));
    // Per side: shift the frame so its wrist is the skeleton's, and note how far the rig must turn the hand so it
    // runs in line with the forearm (clockwise degrees on screen, as DOMMatrix.rotate takes them).
    const fit = [0, 1].map((side) => {
      const line = forearmLine(keep, side), [wx, wy] = WRISTS[side], [ex, ey] = ELBOWS[side];
      const bone = Math.atan((wx - ex) / (wy - ey)) * 180 / Math.PI;
      return { dx: Math.round(wx - line.x72), turn: Math.round(line.angle - bone) };
    });
    for (let p = 0; p < N * N; p++) {
      if (!keep[p]) continue;
      const i = p * 4, x = p % N, side = x >= 64 ? 1 : 0, nx = x + fit[side].dx;
      if (nx < 0 || nx >= N) continue;
      const o = (p - x + nx) * 4, c = info(d, i);
      if (skinLike(c)) { const v = shade(c.lum, cuts); put(hSkin, o, v, v, v); } else put(hRest, o, c.r, c.g, c.b);
    }
    k.hands[frame] = { skin: await write(`${sex}-hand-${frame}-skin`, hSkin), rest: await write(`${sex}-hand-${frame}-rest`, hRest) };
    (k.handTurn ??= {})[frame] = { L: fit[0].turn, R: fit[1].turn };
    report.push(`${sex} ${frame} hands shifted ${fit[0].dx}/${fit[1].dx}, turned ${fit[0].turn}°/${fit[1].turn}°`);
  }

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
        // Bare skin redrawn a shade off stays skin (painted in the chosen colour), not robe in the base's grey: the
        // neck above any neckline, and shoulders a robe leaves bare.
        const neck = y <= 37 && x >= 54 && x <= 74;
        if (neck && skinLike(c) && c.lum >= 90) continue; // the body's own neck shows instead
        if (e.bareSkin && b && skinLike(c) && skinLike(b) && Math.abs(c.lum - b.lum) <= 25) continue;
        // Below the sleeve cuff a robe never draws on the hand: edits redraw its outline a pixel off and line its
        // fingers, which painted over the hand turns it into a dark blob (and fights the rig's hand frames).
        if (y >= 76 && HANDS.some(([x0, y0, x1, y1]) => x >= x0 - 1 && x <= x1 + 1 && y <= y1 + 2)
          && (c.lum < 70 || [0, 1, -1, N, -N].some((o) => base[(p + o) * 4 + 3] > 40))) continue;
        put(robe, i, c.r, c.g, c.b);
      }
    }
    // Hanging strands, top down: a strand pixel needs hair right above it (or diagonally); the rest is robe texture.
    const hairAt = new Set(hairPx.map(([i]) => i / 4));
    for (const [i, l, x, y, c] of hanging.sort((a, b) => a[3] - b[3])) {
      if ([-1, 0, 1].some((dx) => hairAt.has((y - 1) * N + x + dx))) { hairPx.push([i, l]); hairAt.add(i / 4); }
      else if (e.robe !== undefined) put(robe, i, c.r, c.g, c.b);
    }
    if (e.robe !== undefined) {
      // Fit the robe to the body under it. The edit redraws the whole figure, a pixel or two off in places, so:
      //  - holes: where the robe's colour happened to match the body, the pixel counted as unchanged and the body
      //    showed through the cloth; a pixel the robe surrounds is the robe's.
      //  - cut: where the body sticks out past the robe (the edit drew the arm's edge further out), the body is
      //    hidden, or it shows beside the sleeve as a ghost outline. Hands and feet stay the body's own.
      const zone = (x, y) => y >= 34 && !handOrFoot(x, y) && !HANDS.some(([x0, y0, x1, y1]) => x >= x0 - 2 && x <= x1 + 2 && y >= y0 - 2 && y <= y1 + 2);
      for (let pass = 0; pass < 3; pass++) {
        const add = [];
        for (let p = 0; p < N * N; p++) {
          const i = p * 4, x = p % N, y = Math.floor(p / N);
          if (robe[i + 3] || d[i + 3] <= 40 || !zone(x, y)) continue;
          if (y <= 37 && x >= 54 && x <= 74) continue; // the neck: skin left out on purpose
          if (e.bareSkin && skinLike(info(d, i))) continue; // bare skin left out on purpose
          let r = 0, o = 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const k2 = ((y + dy) * N + x + dx) * 4;
            if (d[k2 + 3] <= 40) continue;
            o++; if (robe[k2 + 3]) r++;
          }
          if (r >= 0.6 * o) add.push(i);
        }
        for (const i of add) put(robe, i, d[i], d[i + 1], d[i + 2]);
      }
      const cut = Buffer.alloc(N * N * 4);
      for (let p = 0; p < N * N; p++) {
        const i = p * 4, x = p % N, y = Math.floor(p / N);
        if (base[i + 3] > 40 && d[i + 3] <= 40 && zone(x, y)) put(cut, i, 255, 255, 255);
      }
      k.robe[e.robe] = { rest: await write(`${sex}-robe-${e.robe}`, robe), cut: await write(`${sex}-robe-${e.robe}-cut`, cut) };
    }
    if (e.face !== undefined) k.face[e.face] = { skin: await write(`${sex}-face-${e.face}-skin`, fSkin), rest: await write(`${sex}-face-${e.face}-rest`, fRest) };
    if (e.hair !== undefined) {
      // Hair as a shade map, cut by its own tones. Dark pixels on or beside the body's outline are the head's outline
      // redrawn: they stay darkest in any hair colour (white hair must not draw a white ring round the skull).
      const outlineDark = (p) => [0, 1, -1, N, -N].some((o) => { const q = (p + o) * 4; return base[q + 3] > 40 && info(base, q).lum < 60; });
      const ring = (i, l) => l < 70 && outlineDark(i / 4);
      const hairCuts = shadeCuts(hairPx.filter(([i, l]) => !ring(i, l)).map(([, l]) => l));
      const hb = Buffer.alloc(N * N * 4);
      for (const [i, l] of hairPx) { const v = ring(i, l) ? 0 : shade(l, hairCuts); put(hb, i, v, v, v); }
      // Specks: a hair pixel with at most one hair pixel round it is noise from the edit, not a strand.
      for (let pass = 0; pass < 2; pass++) {
        const drop = [];
        for (const [i] of hairPx) {
          const q = i / 4;
          if (!hb[i + 3]) continue;
          const n = [-N - 1, -N, -N + 1, -1, 1, N - 1, N, N + 1].filter((o) => hb[(q + o) * 4 + 3]).length;
          if (n <= 1) drop.push(i);
        }
        for (const i of drop) hb[i + 3] = 0;
      }
      k.hair[e.hair] = { hair: await write(`${sex}-hair-${e.hair}`, hb) };
      report.push(`${sex} hair ${e.hair}: ${hairPx.length}px`);
    }
  }
  // Marks and hairstyles drawn by hand over what the edits gave (see scripts/rig-marks.mjs).
  const head = headOf(base, N, EYES);
  for (let f = 1; f < COUNTS.face; f++) {
    const m = drawFace(f, head, N);
    if (m) for (const p of ["skin", "rest"]) fs.rmSync(`${OUT}/${sex}-face-${f}-${p}.png`, { force: true }); // the edit's own
    if (m) k.face[f] = { skin: await write(`${sex}-face-${f}-skin`, m.skin), rest: await write(`${sex}-face-${f}-rest`, m.rest) };
  }
  for (let h = 1; h < COUNTS.hair; h++) {
    const m = drawHair(h, head, N);
    if (m) { k.hair[h] = { hair: await write(`${sex}-hair-${h}`, m) }; report.push(`${sex} hair ${h}: drawn`); }
  }
  kit[sex] = k;
}
fs.writeFileSync(`${OUT}/kit.json`, JSON.stringify(kit, null, 1) + '\n');
console.log(`rig kit written: ${report.join(', ')}`);
