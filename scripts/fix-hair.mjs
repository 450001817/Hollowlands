// Fixes the Topknot (hair 4) and Twin braids (hair 6) layers in scripts/out/chars/dl, by hand-placed pixel edits
// measured from each base's own head outline (no AI): the knot sits on the crown with a rounded top, the braids
// grow from the back of the skull and hang down the back, and stray strands outside the head are removed.
// Originals are kept in scripts/out/chars/dl-before-fix/. Then run: npm run build-chars
//   node scripts/fix-hair.mjs
import fs from 'fs';
import sharp from 'sharp';

const N = 128;
const DIR = 'scripts/out/chars/dl', BACKUP = 'scripts/out/chars/dl-before-fix';
fs.mkdirSync(BACKUP, { recursive: true });
/** Where the head is on each 128px base: the rows it spans, and the columns to look in. */
const HEAD = { m: { y0: 8, y1: 33, x0: 52, x1: 90 }, f: { y0: 6, y1: 31, x0: 51, x1: 89 } };
// Ash-grey shades (build-chars turns these into the chosen hair colour's ramp, darkest to lightest).
const OUT = [34, 32, 36], DARK = [72, 70, 74], MID = [118, 116, 120], LIGHT = [168, 166, 170], BEAD = [214, 208, 196];

const load = async (f) => (await sharp(f).ensureAlpha().raw().toBuffer());
const at = (x, y) => (y * N + x) * 4;

for (const sex of ['m', 'f']) {
  const base = await load(`scripts/out/chars/${sex}-base.png`);
  const opaque = (x, y) => x >= 0 && y >= 0 && x < N && y < N && base[at(x, y) + 3] > 40;
  const H = HEAD[sex];
  // The head's outline: for each row, its back (leftmost) and front (rightmost) edge.
  const rows = {};
  for (let y = H.y0; y <= H.y1; y++) {
    const xs = [];
    for (let x = H.x0; x <= H.x1; x++) if (opaque(x, y)) xs.push(x);
    if (xs.length) rows[y] = { back: Math.min(...xs), front: Math.max(...xs) };
  }
  const top = Math.min(...Object.keys(rows).map(Number));
  const crownX = Math.round((rows[top].back + rows[top].front) / 2);

  for (const n of [4, 6]) {
    const file = `${DIR}/${sex}-hair-${n}.png`;
    const backup = `${BACKUP}/${sex}-hair-${n}.png`;
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
    const src = await load(backup);
    const out = Buffer.alloc(N * N * 4);
    const put = (x, y, c, a = 255) => { if (x < 0 || y < 0 || x >= N || y >= N) return; const i = at(x, y); out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = a; };
    // Keep only what sits on the head itself (scalp hair, stubble): drop the old knot / braids and stray strands.
    for (let y = top; y <= H.y1; y++) {
      const r = rows[y];
      if (!r) continue;
      for (let x = r.back - 1; x <= r.front; x++) {
        const i = at(x, y);
        if (src[i + 3] && opaque(x, y)) { out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = src[i + 3]; }
      }
    }
    if (n === 4) {
      // Topknot: a rounded knot tied on the crown, a little back of centre, with a cloth tie at its base.
      const cx = crownX - 2, baseY = top + 1;
      const shape = [ // rows from the top of the knot down: half-widths
        1, 2, 3, 3, 3, 2,
      ];
      shape.forEach((hw, k) => {
        const y = baseY - shape.length + k;
        for (let x = cx - hw; x <= cx + hw; x++) {
          const edge = x === cx - hw || x === cx + hw || k === 0;
          put(x, y, edge ? OUT : x < cx ? MID : x === cx ? LIGHT : DARK);
        }
      });
      for (let x = cx - 2; x <= cx + 2; x++) put(x, baseY, x === cx - 2 || x === cx + 2 ? OUT : DARK); // the tie
    } else {
      // Twin braids: two plaits growing from the back of the skull and hanging down the back. The far one first.
      // A braid hangs *behind* the head: wherever it crosses the skull, the skull hides it.
      const behind = (x, y) => y <= H.y1 && rows[y] && x >= rows[y].back && opaque(x, y);
      const braid = (sx, sy, len, drift) => {
        const bput = (x, y, c) => { if (!behind(x, y)) put(x, y, c); };
        for (let k = 0; k < len; k++) {
          const y = sy + k, x = sx + Math.round(drift * k);
          const twist = k % 3; // a plait: alternating light and dark strands
          bput(x - 1, y, OUT); bput(x + 2, y, OUT);
          bput(x, y, twist === 0 ? LIGHT : twist === 1 ? MID : DARK);
          bput(x + 1, y, twist === 0 ? DARK : twist === 1 ? LIGHT : MID);
        }
        // a small bone bead binding the end, and a frayed tip below it
        const ex = sx + Math.round(drift * len), ey = sy + len;
        put(ex - 1, ey, OUT); put(ex, ey, BEAD); put(ex + 1, ey, BEAD); put(ex + 2, ey, OUT);
        put(ex, ey + 1, MID); put(ex + 1, ey + 2, DARK);
      };
      const backAt = (y) => (rows[y] ?? rows[H.y1]).back;
      // Both start just inside the back of the skull, so they emerge from behind its edge.
      const y0 = top + 6;
      braid(backAt(y0) - 1, y0, 24, -0.16); // far braid, swinging a little further back
      braid(backAt(y0 + 3) + 1, y0 + 3, 20, -0.06); // near braid, down behind the neck
    }
    await sharp(out, { raw: { width: N, height: N, channels: 4 } }).png().toFile(file);
    console.log('fixed', file);
  }
}
