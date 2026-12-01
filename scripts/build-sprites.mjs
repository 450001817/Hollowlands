// Trims the transparent margin off every sprite in public/sprites (so feet sit on the ground line)
// and writes src/campaign/sprites.json with each sprite's size, used to scale it inside a scene.
// Run after downloading new sprites: npm run build-sprites
import fs from 'fs';
import sharp from 'sharp';

const dir = 'public/sprites';
const out = {};
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort()) {
  const file = `${dir}/${f}`;
  const buf = fs.readFileSync(file);
  const trimmed = await sharp(buf).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
  // Leave a 1px margin so the outline isn't clipped.
  const img = await sharp(trimmed.data).extend({ top: 1, bottom: 1, left: 1, right: 1, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });
  fs.writeFileSync(file, img.data);
  out[f.replace(/\.png$/, '')] = { w: img.info.width, h: img.info.height };
}
fs.writeFileSync('src/campaign/sprites.json', JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(out).length} sprites`);
