// Installs the chosen Soul Mage sprites (public/mages/<id>.png) and builds each one's soul: a translucent purple copy
// with a soft glow, standing for the soul the mage sends out of the Acropolis (public/mages/<id>-soul.png).
//   node scripts/build-mages.mjs
import fs from 'fs';
import sharp from 'sharp';

/** Which PixelLab candidate became each mage (scripts/out/cand/mage-<id>/<i>.png). */
const PICKS = { AshenOracle: 0, CrimsonRevenant: 2, Thornwitch: 1, FrostSeer: 1, TideCaller: 0 };
fs.mkdirSync('public/mages', { recursive: true });

/** Light → dark violet ramp the soul is drawn in. */
const RAMP = [[28, 8, 52], [74, 30, 130], [130, 72, 200], [186, 140, 240], [236, 214, 255]];
const ramp = (t) => {
  const x = Math.max(0, Math.min(0.999, t)) * (RAMP.length - 1), i = Math.floor(x), f = x - i;
  return RAMP[i].map((v, k) => Math.round(v + (RAMP[i + 1][k] - v) * f));
};

for (const [id, idx] of Object.entries(PICKS)) {
  const src = `scripts/out/cand/mage-${id}/${idx}.png`;
  // Trim the empty margin, keep a 2px border for the glow.
  const trimmed = await sharp(src).trim({ threshold: 1 }).extend({ top: 3, bottom: 3, left: 3, right: 3, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  fs.writeFileSync(`public/mages/${id}.png`, trimmed);
  const { data, info } = await sharp(trimmed).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const out = Buffer.alloc(W * H * 4);
  const solid = (x, y) => x >= 0 && y >= 0 && x < W && y < H && data[(y * W + x) * 4 + 3] > 40;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (data[i + 3] > 40) {
      const lum = (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]) / 255;
      const [r, g, b] = ramp(0.15 + lum * 1.05);
      out[i] = r; out[i + 1] = g; out[i + 2] = b; out[i + 3] = 178; // ~70% opaque
    } else {
      // A soft glow: pixels next to the figure get a faint violet haze.
      let near = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (solid(x + dx, y + dy)) near++;
      if (near) { out[i] = 167; out[i + 1] = 125; out[i + 2] = 224; out[i + 3] = Math.min(90, 18 + near * 7); }
    }
  }
  await sharp(out, { raw: { width: W, height: H, channels: 4 } }).png().toFile(`public/mages/${id}-soul.png`);
  console.log(id, W, H);
}
