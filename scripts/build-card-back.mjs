// Builds the card back: the stone frame from ../Frames/CardBack.png (kept pixel for pixel), and inside it the orb of
// souls from the landing page (the same dithered drawing as src/ui/Orb.tsx, frozen on one frame) set in a stone ring
// that is tied to the frame's side studs. Writes public/cards/CardBack.png.   node scripts/build-card-back.mjs
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const src = path.join(root, '..', 'Frames', 'CardBack.png');
const out = path.join(root, 'public', 'cards', 'CardBack.png');

const { data, info } = await sharp(src).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const W = info.width, H = info.height, S = 7.5; // the frame is 100×140 art pixels drawn 7.5× up
const GW = Math.round(W / S), GH = Math.round(H / S);
const at = (x, y) => { const i = (Math.floor((y + 0.5) * S) * W + Math.floor((x + 0.5) * S)) * 3; return [data[i], data[i + 1], data[i + 2]]; };

// The panel inside the frame: every row between the leftmost and rightmost cell of the old background colour.
const isBg = ([r, g, b]) => r === 85 && g === 56 && b === 93;
const inside = Array.from({ length: GH }, () => new Array(GW).fill(false));
for (let y = 0; y < GH; y++) {
  let lo = -1, hi = -1;
  for (let x = 0; x < GW; x++) if (isBg(at(x, y))) { if (lo < 0) lo = x; hi = x; }
  if (lo >= 0) for (let x = lo; x <= hi; x++) inside[y][x] = true;
}

const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
const PAL = ['#12061f', '#2a0f4a', '#4a1a80', '#7433c2', '#a463f0', '#d2a6ff', '#f4e8ff'].map(hex);
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);
const STONE = { hi: [104, 99, 116], mid: [82, 79, 92], lo: [62, 59, 71], deep: [48, 47, 54], ink: [4, 7, 7] };
const dith = (v, x, y) => PAL[Math.max(0, Math.min(PAL.length - 1, Math.round(v * (PAL.length - 1) + BAYER[(y & 3) * 4 + (x & 3)] * 0.9)))];
const mix = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));

let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

const CX = 49.5, CY = 69.5;
const RING_IN = 30, RING_OUT = 34.5; // the stone ring (with an ink line either side)
const grid = Array.from({ length: GH }, () => new Array(GW).fill(null));

// 1. The field: deep violet, dithered, glowing faintly towards the orb.
for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) if (inside[y][x]) {
  const d = Math.hypot(x - CX, y - CY);
  grid[y][x] = dith(0.02 + 0.13 * Math.max(0, 1 - d / 40) ** 1.5, x, y);
}

// 2. Stars, kept out of the ring.
for (let k = 0; k < 70; k++) {
  const x = Math.floor(rnd() * GW), y = Math.floor(rnd() * GH);
  const d = Math.hypot(x - CX, y - CY);
  if (!inside[y]?.[x] || (d > RING_IN - 2 && d < RING_OUT + 2) || d < 27) continue;
  const big = rnd() < 0.12;
  grid[y][x] = big ? PAL[5] : PAL[rnd() < 0.7 ? 2 : 3];
  if (big) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (inside[y + dy]?.[x + dx]) grid[y + dy][x + dx] = PAL[3];
}

// 3. Stone spokes from the ring out to the frame's side studs, and short ones up and down.
const spoke = (x, y, horizontal) => {
  if (!inside[y]?.[x]) return;
  const edge = horizontal ? y : x, mid = horizontal ? CY : CX;
  const off = edge - Math.floor(mid);
  grid[y][x] = off === -2 || off === 2 ? STONE.ink : off === -1 ? STONE.hi : off === 0 ? STONE.mid : STONE.lo;
};
for (let x = 0; x < GW; x++) for (let dy = -2; dy <= 2; dy++) if (Math.abs(x - CX) > RING_OUT) spoke(x, Math.floor(CY) + dy, true);
for (let y = 0; y < GH; y++) for (let dx = -2; dx <= 2; dx++) {
  const d = Math.abs(y - CY);
  if (d > RING_OUT && d < RING_OUT + 9) spoke(Math.floor(CX) + dx, y, false);
}
// A diamond stud at the end of each vertical spoke.
for (const sy of [Math.floor(CY - RING_OUT - 11), Math.floor(CY + RING_OUT + 11)]) for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
  const m = Math.abs(dx) + Math.abs(dy), x = Math.floor(CX) + dx, y = sy + dy;
  if (m > 3 || !inside[y]?.[x]) continue;
  grid[y][x] = m === 3 ? STONE.ink : m === 0 ? PAL[4] : dx + dy < 0 ? STONE.hi : STONE.lo;
}

// 4. The stone ring, lit from the top left like the frame.
for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) if (inside[y][x]) {
  const d = Math.hypot(x - CX, y - CY);
  if (d < RING_IN - 1 || d >= RING_OUT + 1) continue;
  if (d < RING_IN || d >= RING_OUT) { grid[y][x] = STONE.ink; continue; }
  const light = -((x - CX) + (y - CY)) / d; // +1 top left, -1 bottom right
  const band = (d - RING_IN) / (RING_OUT - RING_IN);
  let c = light > 0.45 ? STONE.hi : light < -0.45 ? STONE.lo : STONE.mid;
  if (band > 0.66 && light < 0.2) c = STONE.deep;
  // Notches every 30°, like the joints in the frame.
  const ang = (Math.atan2(y - CY, x - CX) * 180) / Math.PI + 360;
  if (ang % 30 < 3.5 && band > 0.2 && band < 0.8) c = STONE.deep;
  grid[y][x] = c;
}

// 5. The orb of souls itself (src/ui/Orb.tsx, one frame of it), centred in the ring.
const OW = 59, oc = (OW - 1) / 2, R = OW * 0.28, t = 1.35;
const ox = Math.round(CX - oc), oy = Math.round(CY - oc);
const put = (x, y, col, a) => { if (!inside[y]?.[x] || Math.hypot(x - CX, y - CY) >= RING_IN - 1) return; grid[y][x] = a >= 255 ? col : mix(grid[y][x], col, a / 255); };
const pulse = 1 + 0.04 * Math.sin(t * 2.1);
for (let y = 0; y < OW; y++) for (let x = 0; x < OW; x++) {
  const dx = (x - oc) / (R * pulse), dy = (y - oc) / (R * pulse);
  const r = Math.sqrt(dx * dx + dy * dy);
  let v;
  if (r < 1) {
    const ang = Math.atan2(dy, dx);
    const swirl = 0.5 + 0.5 * Math.sin(5 * ang + 9 * r - t * 3.2 + 1.6 * Math.sin(t * 0.8 + r * 5));
    const swirl2 = 0.5 + 0.5 * Math.sin(-3 * ang + 6 * r + t * 2.1);
    v = 0.25 + 0.55 * (1 - r) ** 0.7 + 0.32 * swirl * (1 - r * 0.4) + 0.12 * swirl2;
    if (r > 0.86) v += (r - 0.86) * 2.2;
    v = Math.min(1, v);
  } else v = 0.42 * Math.max(0, 1 - (r - 1) / 0.9) ** 2 * (0.85 + 0.15 * Math.sin(t * 3 + r * 6));
  const q = v * (PAL.length - 1) + BAYER[(y & 3) * 4 + (x & 3)] * 0.9;
  const k = Math.max(0, Math.min(PAL.length - 1, Math.round(q)));
  if (r >= 1 && k === 0) continue;
  put(ox + x, oy + y, PAL[k], r < 1 ? 255 : Math.min(255, 90 + k * 40));
}
// Motes on tilted orbits, with short trails; hidden behind the orb.
for (let m = 0; m < 30; m++) {
  const a0 = rnd() * Math.PI * 2, mr = 1.15 + rnd() * 0.5, sp = rnd() < 0.8 ? 1 : -1, tilt = 0.25 + rnd() * 0.45;
  for (let k = 0; k < 4; k++) {
    const ak = a0 - k * 0.09 * sp;
    const x = Math.round(oc + Math.cos(ak) * mr * R), y = Math.round(oc + Math.sin(ak) * mr * R * tilt);
    if (Math.sin(ak) < 0 && Math.hypot(x - oc, y - oc) < R * pulse) continue;
    put(ox + x, oy + y, PAL[Math.max(3, PAL.length - 1 - k)], 255 - k * 45);
  }
}

// Paint the panel back over the frame at full size.
const outBuf = Buffer.from(data);
for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
  const gx = Math.floor(px / S), gy = Math.floor(py / S);
  const c = grid[gy]?.[gx];
  if (!c) continue;
  const i = (py * W + px) * 3;
  outBuf[i] = c[0]; outBuf[i + 1] = c[1]; outBuf[i + 2] = c[2];
}
fs.writeFileSync(out, await sharp(outBuf, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer());
console.log(`wrote ${path.relative(root, out)}`);
