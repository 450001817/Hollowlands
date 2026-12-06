// Renders the landing page's soul orb (src/ui/Orb.tsx, one still frame) into launcher/hollowlands.ico.
import fs from 'node:fs';
import zlib from 'node:zlib';

const PALETTE = ['#12061f', '#2a0f4a', '#4a1a80', '#7433c2', '#a463f0', '#d2a6ff', '#f4e8ff'].map((h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16)));
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.5);
let seed = 7;
const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

/** The orb at canvas size W, as RGBA. Same maths as Orb.tsx at t = 1.2s, with a fixed seed for the motes. */
function orb(W, t = 1.2) {
  seed = 7;
  const c = (W - 1) / 2, R = W * 0.34, d = new Uint8Array(W * W * 4);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    const dx = (x - c) / R, dy = (y - c) / R, r = Math.hypot(dx, dy);
    let v;
    if (r < 1) {
      const ang = Math.atan2(dy, dx);
      const swirl = 0.5 + 0.5 * Math.sin(5 * ang + 9 * r - t * 3.2 + 1.6 * Math.sin(t * 0.8 + r * 5));
      const swirl2 = 0.5 + 0.5 * Math.sin(-3 * ang + 6 * r + t * 2.1);
      v = 0.25 + 0.55 * (1 - r) ** 0.7 + 0.32 * swirl * (1 - r * 0.4) + 0.12 * swirl2;
      if (r > 0.86) v += (r - 0.86) * 2.2;
      v = Math.min(1, v);
    } else v = 0.42 * Math.max(0, 1 - (r - 1) / 0.45) ** 2; // halo, kept inside the icon
    const i = (y * W + x) * 4;
    const k = Math.max(0, Math.min(6, Math.round(v * 6 + (W >= 32 ? BAYER[(y & 3) * 4 + (x & 3)] * 0.9 : 0))));
    if (r >= 1 && k === 0) continue;
    d.set([...PALETTE[k], r < 1 ? 255 : Math.min(255, 90 + k * 40)], i);
  }
  if (W >= 32) for (let n = 0; n < Math.round(W * 0.25); n++) {
    const a = rand() * Math.PI * 2, mr = 1.1 + rand() * 0.25, sp = rand() < 0.8 ? 1 : -1, tilt = 0.25 + rand() * 0.45;
    for (let k = 0; k < 4; k++) {
      const ak = a - k * 0.09 * sp, x = Math.round(c + Math.cos(ak) * mr * R), y = Math.round(c + Math.sin(ak) * mr * R * tilt);
      if ((Math.sin(ak) < 0 && Math.hypot(x - c, y - c) < R) || x < 0 || y < 0 || x >= W || y >= W) continue;
      d.set([...PALETTE[Math.max(3, 6 - k)], 255 - k * 45], (y * W + x) * 4);
    }
  }
  return d;
}
/** Nearest-neighbour upscale, so the pixel art stays crisp. */
function up(src, W, f) {
  const N = W * f, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) d.set(src.subarray(((y / f | 0) * W + (x / f | 0)) * 4, ((y / f | 0) * W + (x / f | 0)) * 4 + 4), (y * N + x) * 4);
  return d;
}
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function png(rgba, W) {
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const raw = Buffer.alloc(W * (W * 4 + 1));
  for (let y = 0; y < W; y++) Buffer.from(rgba.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W); ihdr.writeUInt32BE(W, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const images = [[16, orb(16)], [24, orb(24)], [32, orb(32)], [48, orb(48)], [64, up(orb(32), 32, 2)], [128, up(orb(64), 64, 2)], [256, up(orb(64), 64, 4)]].map(([W, d]) => [W, png(d, W)]);
const head = Buffer.alloc(6 + 16 * images.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
let off = head.length;
images.forEach(([W, p], n) => { const e = 6 + 16 * n; head[e] = W % 256; head[e + 1] = W % 256; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(p.length, e + 8); head.writeUInt32LE(off, e + 12); off += p.length; });
const dir = new URL('.', import.meta.url);
fs.writeFileSync(new URL('hollowlands.ico', dir), Buffer.concat([head, ...images.map(([, p]) => p)]));
fs.writeFileSync(new URL('orb-preview.png', dir), images.at(-1)[1]);
console.log('wrote hollowlands.ico');
