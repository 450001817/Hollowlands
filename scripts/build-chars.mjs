// Builds the character-creator kit in public/chars from the PixelLab bases and inpainted layers in scripts/out/chars.
// Each layer is split into `rest` (drawn as is) and shade maps for skin and hair (grey 0/64/128/192/255),
// which src/ui/character.ts paints with the chosen skin and hair colours.
//   node scripts/build-chars.mjs
import fs from 'fs';
import sharp from 'sharp';

const SRC = 'scripts/out/chars', OUT = 'public/chars', N = 128;
const COUNTS = { hair: 7, face: 6, robe: 7 }; // index 0 of hair and face is the base itself
const HEAD_BOTTOM = { m: 33, f: 32 }; // skin in a hair layer is kept only above this row (scalp, ears)
/** Where the casting hands are on each 128px base (the spell orb is drawn there). */
const HAND = { m: [99, 41], f: [98, 40] };
/** Eye sockets and hands on each 128px base, as [x0, y0, x1, y1] (inclusive): where soul fire is lit. */
const EYES = { m: [[69, 22, 73, 24], [76, 22, 78, 24]], f: [[67, 20, 72, 22], [75, 20, 77, 22]] };
const HANDS = { m: [80, 34, 101, 48], f: [80, 32, 100, 46] };
/** Empty pixels kept around the figure: room for the outline drawn at runtime. */
const MARGIN = 2;
/** Every layer written, cropped at the end to one box around the whole figure (so they still line up). */
const written = [];
let bx0 = N, by0 = N, bx1 = 0, by1 = 0;

const load = async (f) => (await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true })).data;
const rgb2hsv = (r, g, b) => {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn;
  let h = 0;
  if (d) { const R = r / 255, G = g / 255, B = b / 255; h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, mx ? d / mx : 0, mx];
};
/** Warm, moderately saturated, not too dark: the bases' skin. */
const isSkin = (d, i) => { const [h, s, v] = rgb2hsv(d[i], d[i + 1], d[i + 2]); return h >= 8 && h <= 52 && s >= 0.12 && s <= 0.7 && v >= 0.2; };
const lum = (d, i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
const differs = (a, b, i) => (a[i + 3] > 0) !== (b[i + 3] > 0) || Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24;
/** Four luminance cut points splitting these values into five equal groups. */
const cuts = (vals) => { const s = [...vals].sort((a, b) => a - b); return [0.2, 0.4, 0.6, 0.8].map((q) => s[Math.floor(q * (s.length - 1))] ?? 128); };
const level = (v, c) => c.filter((x) => v > x).length * 64 - (c.filter((x) => v > x).length === 4 ? 1 : 0);

async function write(name, buf) {
  if (!buf.some((v, i) => i % 4 === 3 && v)) return undefined;
  for (let p = 0; p < N * N; p++) {
    if (!buf[p * 4 + 3]) continue;
    const x = p % N, y = Math.floor(p / N);
    bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y);
  }
  written.push([name, buf]);
  return name;
}
const blank = () => Buffer.alloc(N * N * 4);
const put = (buf, i, r, g, b) => { buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255; };

fs.mkdirSync(`${OUT}/m`, { recursive: true });
fs.mkdirSync(`${OUT}/f`, { recursive: true });
const kit = { w: N, h: N };
for (const sex of ['m', 'f']) {
  const base = await load(`${SRC}/${sex}-base.png`);
  const skinCuts = cuts(Array.from({ length: N * N }, (_, p) => p * 4).filter((i) => base[i + 3] && isSkin(base, i)).map((i) => lum(base, i)));
  const split = async (name, data, { onlyDiff, skinOk = () => true, hair = false }) => {
    const rest = blank(), skin = blank(), hairB = blank();
    const hairIdx = [];
    for (let p = 0; p < N * N; p++) {
      const i = p * 4;
      if (!data[i + 3] || (onlyDiff && !differs(data, base, i))) continue;
      if (isSkin(data, i)) { if (skinOk(p)) { const v = level(lum(data, i), skinCuts); put(skin, i, v, v, v); } }
      else if (hair) hairIdx.push(i);
      else put(rest, i, data[i], data[i + 1], data[i + 2]);
    }
    if (hair) { const hc = cuts(hairIdx.map((i) => lum(data, i))); for (const i of hairIdx) { const v = level(lum(data, i), hc); put(hairB, i, v, v, v); } }
    const out = {};
    for (const [k, b] of [['rest', rest], ['skin', skin], ['hair', hairB]]) { const f = await write(`${sex}/${name}-${k}.png`, b); if (f) out[k] = f; }
    return out;
  };
  const sk = { base: await split('base', base, { onlyDiff: false }), hair: [null], face: [null], robe: [] };
  for (const part of ['hair', 'face', 'robe']) for (let n = part === 'robe' ? 0 : 1; n < COUNTS[part]; n++) {
    const file = `${SRC}/dl/${sex}-${part}-${n}.png`;
    if (!fs.existsSync(file)) { console.log('missing', file); sk[part].push(null); continue; }
    const data = await load(file);
    sk[part].push(await split(`${part}-${n}`, data, {
      onlyDiff: true,
      hair: part === 'hair',
      skinOk: part === 'hair' ? (p) => Math.floor(p / N) <= HEAD_BOTTOM[sex] : () => true,
    }));
  }
  kit[sex] = sk;
}
const crop = { left: Math.max(0, bx0 - MARGIN), top: Math.max(0, by0 - MARGIN) };
crop.width = Math.min(N, bx1 + MARGIN + 1) - crop.left;
crop.height = Math.min(N, by1 + MARGIN + 1) - crop.top;
for (const d of ['m', 'f']) for (const old of fs.readdirSync(`${OUT}/${d}`)) fs.unlinkSync(`${OUT}/${d}/${old}`);
for (const [name, buf] of written) await sharp(buf, { raw: { width: N, height: N, channels: 4 } }).extract(crop).png().toFile(`${OUT}/${name}`);
kit.w = crop.width;
kit.h = crop.height;
kit.hand = Object.fromEntries(Object.entries(HAND).map(([k, [x, y]]) => [k, [+((100 * (x - crop.left)) / crop.width).toFixed(1), +((100 * (y - crop.top)) / crop.height).toFixed(1)]]));
const shift = ([x0, y0, x1, y1]) => [x0 - crop.left, y0 - crop.top, x1 - crop.left, y1 - crop.top];
kit.eyes = { m: EYES.m.map(shift), f: EYES.f.map(shift) };
kit.hands = { m: shift(HANDS.m), f: shift(HANDS.f) };
fs.writeFileSync(`${OUT}/kit.json`, JSON.stringify(kit, null, 1) + '\n');
console.log('crop', crop);
console.log('kit written:', fs.readdirSync(`${OUT}/m`).length + fs.readdirSync(`${OUT}/f`).length, 'layer files');
