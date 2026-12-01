// Redraws three hair layers in scripts/out/chars/dl by hand-placed pixels (no AI), measured from each base's own outline:
//   4 Topknot      a cap pulled tight over the skull (never past its outline) and a round bun tied on the crown
//   5 Tangled mane the original mane, with its box-cut top and back edges grown out into ragged, uneven tufts
//   6 Twin braids  a cap with a hairline, and two plaits growing from behind the ear and hanging down the back's outline
// Originals are kept in scripts/out/chars/dl-before-fix/. Then: node scripts/build-chars.mjs
//   node scripts/redraw-hair.mjs
import fs from 'fs';
import sharp from 'sharp';

const N = 128, DIR = 'scripts/out/chars/dl', BACKUP = 'scripts/out/chars/dl-before-fix';
fs.mkdirSync(BACKUP, { recursive: true });
/** The head on each 128px base: rows it spans and columns to look in. */
const HEAD = { m: { y0: 4, y1: 33, x0: 50, x1: 92 }, f: { y0: 2, y1: 31, x0: 49, x1: 91 } };
// Ash-grey shades (build-chars maps hair pixels by brightness onto the chosen hair colour's ramp).
const OUT = [30, 28, 32], DARK = [70, 68, 72], MID = [112, 110, 114], LIGHT = [156, 154, 158], SHINE = [196, 194, 198];

const load = async (f) => sharp(f).ensureAlpha().raw().toBuffer();
const at = (x, y) => (y * N + x) * 4;
/** A tiny deterministic noise, so the drawings come out the same every run. */
const noise = (k) => { const s = Math.sin(k * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

for (const sex of ['m', 'f']) {
  const base = await load(`scripts/out/chars/${sex}-base.png`);
  const opaque = (x, y) => x >= 0 && y >= 0 && x < N && y < N && base[at(x, y) + 3] > 40;
  const H = HEAD[sex];
  // The skull's outline, row by row: back (left) and front (right) edges. The head is the topmost blob.
  const rows = {};
  for (let y = H.y0; y <= H.y1; y++) {
    const xs = [];
    for (let x = H.x0; x <= H.x1; x++) if (opaque(x, y)) xs.push(x);
    if (xs.length) rows[y] = { back: Math.min(...xs), front: Math.max(...xs) };
  }
  const top = Math.min(...Object.keys(rows).map(Number));
  const crownX = Math.round((rows[top].back + rows[top].front) / 2);
  const inSkull = (x, y) => rows[y] && x >= rows[y].back && x <= rows[y].front && opaque(x, y);
  /** The body's back edge (leftmost opaque pixel) on a row below the head. */
  const bodyBack = (y) => { for (let x = 20; x < 100; x++) if (opaque(x, y)) return x; return null; };

  const canvas = () => {
    const out = Buffer.alloc(N * N * 4);
    const put = (x, y, c) => { if (x < 0 || y < 0 || x >= N || y >= N) return; const i = at(x, y); out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255; };
    const has = (x, y) => x >= 0 && y >= 0 && x < N && y < N && out[at(x, y) + 3] > 0;
    return { out, put, has };
  };
  /**
   * A cap of hair over the skull, down to a hairline that runs from `frontY` rows below the crown at the brow to
   * `backY` behind the ear. It follows the skull exactly, with one row of volume on top; strands run back from the brow.
   */
  const cap = (c, frontY, backY) => {
    const r0 = rows[top], span = (x) => (x - r0.back) / Math.max(1, r0.front - r0.back);
    const line = (x) => top + Math.round(backY + (frontY - backY) * Math.min(1, Math.max(0, span(x))));
    for (let y = top; y <= H.y1; y++) {
      const r = rows[y];
      if (!r) continue;
      for (let x = r.back; x <= r.front; x++) {
        if (!inSkull(x, y) || y > line(x)) continue;
        const edge = !inSkull(x - 1, y) || y === line(x) || !inSkull(x, y - 1);
        // Shading: lit from the upper front; darker toward the back and the hairline; strands on a diagonal.
        const lit = (x - r.back) / Math.max(1, r.front - r.back) - (y - top) / 14;
        const strand = (x + 2 * y) % 4 === 0;
        put(c, x, y, edge ? DARK : strand ? DARK : lit > 0.45 ? LIGHT : lit > 0.05 ? MID : DARK);
      }
    }
    // A row of volume over the crown, so the hair sits on the head rather than painted on it.
    for (let x = rows[top].back + 1; x <= rows[top].front - 2; x++) put(c, x, top - 1, x > crownX ? MID : DARK);
  };
  const put = (c, x, y, col) => c.put(x, y, col);

  // ── 4: Topknot ──
  {
    const c = canvas();
    cap(c, 3, 10);
    // A round bun on the crown, a little back of centre, lit from the front, and a dark tie where it meets the head.
    const cx = crownX - 1, by = top - 2; // the bun's bottom row
    const bun = [1, 2, 3, 3, 3, 2]; // half-widths, top row first
    bun.forEach((hw, k) => {
      const y = by - (bun.length - 1) + k;
      for (let x = cx - hw; x <= cx + hw; x++) {
        const rim = x === cx - hw || x === cx + hw || k === 0;
        const lit = x - cx + (bun.length - k) * 0.4;
        put(c, x, y, rim ? OUT : lit > 2.4 ? SHINE : lit > 1 ? LIGHT : lit > -1 ? MID : DARK);
      }
    });
    for (let x = cx - 2; x <= cx + 2; x++) put(c, x, by + 1, x === cx - 2 || x === cx + 2 ? OUT : DARK); // the tie
    await save(sex, 4, c.out);
  }

  // ── 6: Twin braids ──
  {
    const c = canvas();
    cap(c, 4, 13);
    // Two plaits from behind the ear, hanging down along the back's outline (half on it, half past it), so they lie on
    // the back like real hair instead of floating over the shoulder. The far one is in shadow, a step further in.
    const plait = (startY, len, inset, shade) => {
      let x = rows[startY].back + 1 + inset;
      for (let k = 0; k < len; k++) {
        const y = startY + k;
        const edge = y <= H.y1 && rows[y] ? rows[y].back : bodyBack(y);
        if (edge !== null) { const want = edge + inset; x += Math.sign(want - x); } // follow the back, a pixel a row
        const [a, b] = shade ? [DARK, MID] : [MID, LIGHT];
        // The classic plait: the strands cross every other row.
        if (k % 2 === 0) { put(c, x - 1, y, OUT); put(c, x, y, b); put(c, x + 1, y, a); put(c, x + 2, y, OUT); }
        else { put(c, x - 1, y, OUT); put(c, x, y, a); put(c, x + 1, y, b); put(c, x + 2, y, OUT); }
      }
      // A bone bead binds the end, and the tip frays below it.
      const ey = startY + len, ex = x;
      put(c, ex - 1, ey, OUT); put(c, ex, ey, SHINE); put(c, ex + 1, ey, LIGHT); put(c, ex + 2, ey, OUT);
      put(c, ex, ey + 1, shade ? DARK : MID); put(c, ex + 1, ey + 1, DARK); put(c, ex, ey + 2, DARK);
    };
    const y0 = top + 11;
    plait(y0, 20, 3, true);   // the far braid, in shadow
    plait(y0 + 2, 22, 0, false); // the near braid, on the back's edge
    await save(sex, 6, c.out);
  }

  // ── 5: Tangled mane: grow the box-cut edges out ──
  {
    const file = `${DIR}/${sex}-hair-5.png`, backup = `${BACKUP}/${sex}-hair-5.png`;
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
    const src = await load(backup), out = Buffer.from(src);
    const a = (x, y) => x >= 0 && y >= 0 && x < N && y < N && src[at(x, y) + 3] > 40;
    const copy = (fx, fy, tx, ty) => { if (tx < 0 || ty < 0) return; const i = at(fx, fy), j = at(tx, ty); for (let q = 0; q < 4; q++) out[j + q] = src[i + q]; };
    // Grow a column of hair up to row `to`, continuing its own texture, with its original edge pixel on top.
    const grow = (x, from, to) => {
      for (let k = 1; k <= from - to; k++) copy(x, from + ((k - 1) % 3) + 1, x, from - k);
      copy(x, from, x, to);
    };
    const tops = [];
    for (let x = 0; x < N; x++) { let t = -1; for (let y = 0; y < 60; y++) if (a(x, y)) { t = y; break; } tops[x] = t; }
    // 1. The crown: the longest run of columns whose tops lie within 3 rows of each other is the box's top edge.
    //    Round it into a dome, with uneven tufts, so the mane rises off the head instead of stopping on a line.
    let best = [0, -1];
    for (let x = 0; x < N; x++) {
      if (tops[x] < 0) continue;
      let lo = tops[x], hi = tops[x], e = x;
      while (e + 1 < N && tops[e + 1] >= 0 && Math.max(hi, tops[e + 1]) - Math.min(lo, tops[e + 1]) <= 3) { e++; lo = Math.min(lo, tops[e]); hi = Math.max(hi, tops[e]); }
      if (e - x > best[1] - best[0]) best = [x, e];
    }
    const [x0, x1] = best, floor = Math.min(...tops.slice(x0, x1 + 1));
    for (let x = x0; x <= x1; x++) {
      const arc = Math.sin(Math.PI * (x - x0 + 0.5) / (x1 - x0 + 1));
      const want = floor + 1 - Math.round(arc * 2.6 + (noise(x + (sex === 'f' ? 50 : 0)) > 0.7 ? 1 : 0));
      if (want < tops[x]) grow(x, tops[x], Math.max(2, want)); // two rows clear of the edge: room for the outline
    }
    // 2. The back shelf: where the top drops by 8+ rows from one column to the next, the back hair was cut square.
    //    Slope it down from the head instead, so the hair falls from the skull.
    for (let x = N - 2; x >= 0; x--) {
      if (tops[x] < 0 || tops[x + 1] < 0 || tops[x] - tops[x + 1] < 8) continue;
      for (let c = x, k = 1; c >= 0 && tops[c] >= tops[x] - 1; c--, k++) {
        const want = tops[x + 1] + Math.round(k * 2.6);
        if (want < tops[c]) grow(c, tops[c], want);
      }
    }
    // 3. The back edge: a long run of rows sharing the same leftmost column is the box's side. Give it a ragged but
    //    connected fringe (every row grows at least a pixel, tufts reach further).
    const lefts = [];
    for (let y = 0; y < N; y++) { let l = -1; for (let x = 0; x < N; x++) if (src[at(x, y) + 3] > 40) { l = x; break; } lefts[y] = l; }
    const counts = {};
    for (const l of lefts) if (l >= 0) counts[l] = (counts[l] ?? 0) + 1;
    const [l0, n] = Object.entries(counts).sort((p, q) => q[1] - p[1])[0];
    if (n >= 6) {
      const L = Number(l0);
      for (let y = 0; y < N; y++) {
        if (lefts[y] !== L) continue;
        const h = 1 + Math.round(0.9 + 0.9 * Math.sin(y * 0.7 + (sex === 'f' ? 1 : 0)) + (noise(y * 5.3) > 0.8 ? 1 : 0));
        for (let k = 1; k <= h; k++) copy(L + Math.min(k, 2), y, L - k, y);
        copy(L, y, L - h, y);
      }
    }
    await sharp(out, { raw: { width: N, height: N, channels: 4 } }).png().toFile(file);
    console.log('grew out', file, { crown: [x0, x1], back: n >= 6 ? Number(l0) : null });
  }
}

async function save(sex, n, buf) {
  const file = `${DIR}/${sex}-hair-${n}.png`, backup = `${BACKUP}/${sex}-hair-${n}.png`;
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
  await sharp(buf, { raw: { width: N, height: N, channels: 4 } }).png().toFile(file);
  console.log('redrew', file);
}
