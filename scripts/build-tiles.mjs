// Generates the small pixel-art textures used by the UI (src/assets/tiles/*.png).
// Everything is drawn pixel by pixel from a seeded RNG so it's reproducible; the CSS scales them up with
// `image-rendering: pixelated`.   node scripts/build-tiles.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../src/assets/tiles');
fs.mkdirSync(out, { recursive: true });

let seed = 1337;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]; };
const CLEAR = [0, 0, 0, 0];

function canvas(w, h, fill = CLEAR) {
  const px = Array.from({ length: w * h }, () => fill);
  return {
    w, h, px,
    set(x, y, c) { if (x >= 0 && y >= 0 && x < w && y < h) px[y * w + x] = typeof c === 'string' ? hex(c) : c; },
    get(x, y) { return px[y * w + x]; },
    async save(name) {
      const buf = Buffer.alloc(w * h * 4);
      px.forEach((c, i) => buf.set(c, i * 4));
      await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(path.join(out, name));
    },
  };
}

// ---- marble flagstone (board cells), 3 variants ----
async function flagstone(name, base, cracks) {
  const c = canvas(32, 32);
  const [L, M, D, G, H] = base;
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    let col = M;
    const r = rnd();
    if (r < 0.10) col = D; else if (r < 0.22) col = L;
    // soft veins
    if (Math.abs(((x * 0.6 + y) % 23) - 11) < 0.7 && rnd() < 0.7) col = D;
    c.set(x, y, col);
  }
  for (let i = 0; i < 32; i++) { c.set(i, 0, G); c.set(0, i, G); c.set(i, 1, H); c.set(1, i, H); c.set(i, 31, D); c.set(31, i, D); }
  for (let k = 0; k < cracks; k++) {
    let x = 6 + Math.floor(rnd() * 20), y = 6 + Math.floor(rnd() * 20);
    for (let s = 0; s < 9; s++) { c.set(x, y, G); x += rnd() < 0.5 ? 1 : 0; y += rnd() < 0.6 ? 1 : -1; if (rnd() < 0.3) x--; }
  }
  await c.save(name);
}
const MARBLE = ['#c3bcb0', '#aca59a', '#938c82', '#5d574f', '#d8d2c6'];
await flagstone('floor0.png', MARBLE, 0);
await flagstone('floor1.png', MARBLE, 1);
await flagstone('floor2.png', ['#bab3a7', '#a49d92', '#8b847a', '#57514a', '#d0c9bd'], 2);

// ---- plaza paving (running-bond bricks) around the board ----
{
  const c = canvas(16, 16);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const row = Math.floor(y / 4);
    const xo = (x + (row % 2) * 4) % 8;
    let col = rnd() < 0.15 ? '#6e675e' : rnd() < 0.2 ? '#8a8378' : '#7b746a';
    if (y % 4 === 0 || xo === 0) col = '#3f3a34';
    else if (y % 4 === 1 || xo === 1) col = '#948d82';
    c.set(x, y, col);
  }
  await c.save('plaza.png');
}

// ---- temple steps (Kill Zones) ----
{
  const c = canvas(16, 12);
  for (let y = 0; y < 12; y++) for (let x = 0; x < 16; x++) {
    const k = y % 4;
    let col = ['#d2cbbe', '#aaa397', '#9e978b', '#5f5951'][k];
    if (k === 1 || k === 2) { if (rnd() < 0.12) col = '#8f887d'; if (rnd() < 0.05) col = '#c0b9ad'; }
    c.set(x, y, col);
  }
  await c.save('steps.png');
}

// ---- top-down column capital ----
{
  const S = 22, c = canvas(S, S), cx = 10.5, cy = 10.5;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const sd = Math.hypot(x - cx - 2, y - cy - 2); // shadow offset
    const d = Math.hypot(x - cx, y - cy);
    if (d <= 9.6) {
      let col = '#c9c2b5';
      if (d > 8.6) col = '#2a2621';
      else if (d > 7.2) col = (Math.round(Math.atan2(y - cy, x - cx) * 6) % 2) ? '#b3ac9f' : '#8e877b'; // fluting
      else if (d > 6.2) col = '#6f685e';
      else if (d < 3.2) col = '#e7e1d5';
      if (d <= 8.6 && x + y < 15 && d > 3.2 && d <= 6.2) col = '#dcd6ca'; // light from top-left
      c.set(x, y, col);
    } else if (sd <= 9.6) c.set(x, y, [0, 0, 0, 110]);
  }
  await c.save('column.png');
}

// ---- night plateau rock (page background) ----
{
  const c = canvas(24, 24);
  for (let y = 0; y < 24; y++) for (let x = 0; x < 24; x++) {
    const r = rnd();
    c.set(x, y, r < 0.08 ? '#352e40' : r < 0.18 ? '#1d1924' : r < 0.21 ? '#3d3549' : '#26212e');
  }
  // a few pebbles
  for (let k = 0; k < 5; k++) {
    const x = Math.floor(rnd() * 22), y = Math.floor(rnd() * 22);
    c.set(x, y, '#463d54'); c.set(x + 1, y, '#3a3246'); c.set(x, y + 1, '#16131b'); c.set(x + 1, y + 1, '#16131b');
  }
  await c.save('rock.png');
}

// ---- 9-slice frames: 12x12, slice 4, notched corners ----
async function frame(name, { O, H, S, M, F }) {
  const W = 12, c = canvas(W, W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const dx = Math.min(x, W - 1 - x), dy = Math.min(y, W - 1 - y);
    if (dx + dy < 2) continue; // notch
    if (dx + dy === 2 && dx < 2 && dy < 2) { c.set(x, y, O); continue; }
    const d = Math.min(dx, dy);
    const topLeft = (d === dx ? x < W / 2 : y < W / 2);
    let col = F;
    if (d === 0) col = O;
    else if (d === 1) col = topLeft ? H : S;
    else if (d === 2) col = M;
    c.set(x, y, col);
  }
  await c.save(name);
}
await frame('frame-stone.png', { O: '#0b090e', H: '#6e6680', S: '#17131c', M: '#3b3446', F: '#29232f' });
await frame('frame-deep.png', { O: '#0b090e', H: '#4b4459', S: '#100d14', M: '#231e2a', F: '#1a1620' });
await frame('frame-parch.png', { O: '#2a1c0e', H: '#f3e6bf', S: '#8a6a3c', M: '#c7a96f', F: '#dcc38f' });
await frame('frame-btn.png', { O: '#0b090e', H: '#8a82a0', S: '#231e2b', M: '#5a5268', F: '#4b4459' });
await frame('frame-btn-primary.png', { O: '#0b090e', H: '#c39af0', S: '#3e1d66', M: '#8a54c8', F: '#7442b0' });
await frame('frame-btn-danger.png', { O: '#0b090e', H: '#f0958b', S: '#5a1a14', M: '#b2463b', F: '#963a30' });
await frame('frame-gold.png', { O: '#0b090e', H: '#fff0a8', S: '#8a6414', M: '#e8c050', F: [0, 0, 0, 0] });

console.log('wrote', fs.readdirSync(out).join(', '));
