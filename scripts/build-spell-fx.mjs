// Spell cast animations: turns the PixelLab VFX exports in ../CardAssets/SpellFx/<SpellId>.png/.json (a grid
// spritesheet + Phaser-style frame list) into one horizontal strip per spell at public/fx/<SpellId>.png, and writes
// src/ui/spellFx.json with what the player needs: frame size, count, ms per frame, the anchor (the point the effect
// is centred on: a hit point or the ground under a husk) and whether it loops.   npm run build-spell-fx
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const src = path.join(root, '..', 'CardAssets', 'SpellFx');
const out = path.join(root, 'public', 'fx');
fs.mkdirSync(out, { recursive: true });

/** Effects that loop (a standing ward); every other one plays once. */
const LOOPS = new Set(['Protection']);

const meta = {};
for (const f of fs.readdirSync(src).filter((f) => f.endsWith('.json')).sort()) {
  const id = f.replace(/\.json$/, '');
  const sheet = JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));
  const frames = sheet.frames;
  const { w, h } = frames[0].frame;
  const img = sharp(path.join(src, `${id}.png`));
  const parts = [];
  for (let k = 0; k < frames.length; k++) {
    const { x, y } = frames[k].frame;
    parts.push({ input: await img.clone().extract({ left: x, top: y, width: w, height: h }).png().toBuffer(), left: k * w, top: 0 });
  }
  await sharp({ create: { width: w * frames.length, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(parts).png({ compressionLevel: 9, palette: true }).toFile(path.join(out, `${id}.png`));
  const a = sheet.meta?.anchor ?? { x: w / 2, y: h / 2 };
  meta[id] = { w, h, n: frames.length, ms: frames[0].duration, ax: a.x, ay: a.y, ...(LOOPS.has(id) ? { loop: true } : {}) };
}
fs.writeFileSync(path.join(root, 'src', 'ui', 'spellFx.json'), JSON.stringify(meta, null, 1) + '\n');
console.log(`built ${Object.keys(meta).length} spell effects`);
