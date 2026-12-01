// Generates the region UI themes (src/assets/themes/<Region>/*.png): the ground around the battle board, the Kill Zone
// strips, the page background and the 9-slice panel/button frames, each in the region's palette and motifs.
// The board's floor tiles and corner objects come from PixelLab (picked into the same folders by pick-region-art.mjs).
//   node scripts/build-region-themes.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
let seed = 4711;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const hex = (h) => { if (Array.isArray(h)) return h; const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]; };
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

function canvas(w, h) {
  const px = Array.from({ length: w * h }, () => [0, 0, 0, 0]);
  return {
    w, h,
    set(x, y, c) { if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = hex(c); },
    async save(file) {
      const buf = Buffer.alloc(w * h * 4);
      px.forEach((c, i) => buf.set(c, i * 4));
      await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(file);
    },
  };
}

/** Speckled ground: mostly the mid tone, with darker and lighter flecks and a few small clusters (tiles seamlessly). */
async function ground(file, size, { base, dark, light, accent }, clusters = 4) {
  const c = canvas(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const r = rnd(); c.set(x, y, r < 0.12 ? dark : r < 0.2 ? light : base); }
  for (let k = 0; k < clusters; k++) {
    const x = Math.floor(rnd() * size), y = Math.floor(rnd() * size);
    const col = accent && rnd() < 0.5 ? accent : dark;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) c.set((x + dx) % size, (y + dy) % size, col);
    c.set((x + 2) % size, y, light);
  }
  await c.save(file);
}

/** Kill Zone strip (16×12, tiles horizontally): a band of the region's edge — blood, thorns, cliff, surf. */
async function edge(file, rows) {
  const c = canvas(16, 12);
  for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) {
    const band = rows[Math.min(rows.length - 1, Math.floor(y / (12 / rows.length)))];
    c.set(x, y, rnd() < band.n ? band.alt : band.c);
  }
  return c;
}

/** 9-slice frame: 12×12, slice 4, notched corners (same construction as the Acropolis frames). */
async function frame(file, { O, H, S, M, F }) {
  const W = 12, c = canvas(W, W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const dx = Math.min(x, W - 1 - x), dy = Math.min(y, W - 1 - y);
    if (dx + dy < 2) continue;
    if (dx + dy === 2 && dx < 2 && dy < 2) { c.set(x, y, O); continue; }
    const d = Math.min(dx, dy);
    const topLeft = d === dx ? x < W / 2 : y < W / 2;
    c.set(x, y, d === 0 ? O : d === 1 ? (topLeft ? H : S) : d === 2 ? M : F);
  }
  await c.save(file);
}

const THEMES = {
  Bloodflats: {
    plaza: { base: '#5a1e1a', dark: '#3a100e', light: '#74302a', accent: '#d8cbb4' },
    rock: { base: '#1e0c0c', dark: '#120606', light: '#2e1414', accent: '#3e1a18' },
    edge: [{ c: '#2a0806', alt: '#3a0c0a', n: 0.2 }, { c: '#6a1410', alt: '#8a2018', n: 0.25 }, { c: '#9a2a20', alt: '#c0402e', n: 0.2 }, { c: '#4a0e0a', alt: '#6a1410', n: 0.2 }],
    stone: { O: '#0e0606', H: '#8a4a42', S: '#1c0a0a', M: '#4a1c1a', F: '#321212' },
    deep: { O: '#0e0606', H: '#5a2a28', S: '#120606', M: '#2a1010', F: '#1e0b0b' },
    btn: { O: '#0e0606', H: '#a0605a', S: '#2b0f0e', M: '#6a2a26', F: '#5a2420' },
  },
  DarkForest: {
    plaza: { base: '#1f2c1c', dark: '#121a10', light: '#2e4028', accent: '#3a2a18' },
    rock: { base: '#0f1610', dark: '#080c08', light: '#18221a', accent: '#1e3a3c' },
    edge: [{ c: '#0c140c', alt: '#1a2a14', n: 0.3 }, { c: '#1e3418', alt: '#5a3a1e', n: 0.25 }, { c: '#2c4a20', alt: '#3a2214', n: 0.3 }, { c: '#142212', alt: '#5ac0d8', n: 0.04 }],
    stone: { O: '#060a06', H: '#5e7a5a', S: '#0f1a12', M: '#2c3d2c', F: '#1f2c21' },
    deep: { O: '#060a06', H: '#3d523c', S: '#0a120c', M: '#1a261c', F: '#131c15' },
    btn: { O: '#060a06', H: '#7a9a74', S: '#15241a', M: '#46603f', F: '#3a5034' },
  },
  Peaks: {
    plaza: { base: '#b8c8d8', dark: '#8aa0b8', light: '#e4eef6', accent: '#6a86a4' },
    rock: { base: '#1a2432', dark: '#101824', light: '#26344a', accent: '#3a5070' },
    edge: [{ c: '#f2f8fc', alt: '#d8e6f0', n: 0.25 }, { c: '#a8c0d8', alt: '#c8dcec', n: 0.2 }, { c: '#5a7896', alt: '#6e8cac', n: 0.2 }, { c: '#2a3c52', alt: '#34485e', n: 0.2 }],
    stone: { O: '#0a1018', H: '#c8dcec', S: '#2a3a4c', M: '#6f8aa4', F: '#4e6680' },
    deep: { O: '#0a1018', H: '#6c86a0', S: '#152030', M: '#2c3e54', F: '#223246' },
    btn: { O: '#0a1018', H: '#e0eef8', S: '#34495e', M: '#8aa6c0', F: '#6f8ca8' },
  },
  Vast: {
    plaza: { base: '#1e2228', dark: '#121418', light: '#30363e', accent: '#c8c0a8' },
    rock: { base: '#0a161c', dark: '#060e12', light: '#122630', accent: '#1a3a44' },
    edge: [{ c: '#e8f4f0', alt: '#b8dcd8', n: 0.35 }, { c: '#5ab0b0', alt: '#8ad0cc', n: 0.25 }, { c: '#1e6a74', alt: '#2a8088', n: 0.25 }, { c: '#0e3a44', alt: '#164854', n: 0.2 }],
    stone: { O: '#040c10', H: '#5aa0a4', S: '#0a1e24', M: '#24545c', F: '#183c44' },
    deep: { O: '#040c10', H: '#3a7478', S: '#06141a', M: '#143238', F: '#0e262c' },
    btn: { O: '#040c10', H: '#7ac0c4', S: '#0e2a30', M: '#3a7e84', F: '#2c6a70' },
  },
};

for (const [region, t] of Object.entries(THEMES)) {
  const dir = path.resolve(here, '../src/assets/themes', region);
  fs.mkdirSync(dir, { recursive: true });
  await ground(path.join(dir, 'plaza.png'), 16, t.plaza, 3);
  await ground(path.join(dir, 'rock.png'), 24, t.rock, 6);
  await (await edge(null, t.edge)).save(path.join(dir, 'steps.png'));
  await frame(path.join(dir, 'frame-stone.png'), t.stone);
  await frame(path.join(dir, 'frame-deep.png'), t.deep);
  await frame(path.join(dir, 'frame-btn.png'), t.btn);
  console.log(region, fs.readdirSync(dir).join(', '));
}
void pick;
