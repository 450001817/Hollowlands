// Rebuilds every card render from the untouched originals in ../Prototype/_original (each is backed up there first):
//   1. the remastered illustration (../CardAssets/Remastered/<Region>/<id>.png), if there is one, drawn into the
//      art window under the frame;
//   2. creatures: the Soul Value turned the right way up;
//   3. cards whose rules changed (scripts/retexted.json): rules text reprinted (retext-cards.mjs does steps 1–3).
// Writes ../Prototype/<Region>/<id>.png and public/cards/<Region>/<id>.png. Safe to rerun.   npm run build-cards
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { allCards, applyRemaster, flipSoulDigit, groupMask, groupRenders, remasteredArt } from './card-art.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const proto = path.join(root, '..', 'Prototype');
const retexted = fs.existsSync(path.join(root, 'scripts/retexted.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'scripts/retexted.json'), 'utf8')) : [];

let n = 0, art = 0;
for (const c of allCards(root)) {
  const file = path.join(proto, c.region, `${c.id}.png`);
  const backup = path.join(proto, '_original', c.region, `${c.id}.png`);
  if (retexted.includes(c.id)) continue; // rebuilt by retext-cards below (new cards too, from a template card)
  if (!fs.existsSync(file) && !fs.existsSync(backup)) { console.log(`no render for ${c.id}`); continue; }
  if (!fs.existsSync(backup)) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(file, backup); }
  const { data, info } = await sharp(backup).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const img = { data, W: info.width, H: info.height };
  const mask = await groupMask(c.kind, groupRenders(root, c.kind, c.region));
  if (await applyRemaster(img, remasteredArt(root, c.region, c.id), c.kind, mask)) art++;
  if (c.kind === 'creature') flipSoulDigit(img);
  const png = await sharp(img.data, { raw: { width: img.W, height: img.H, channels: 4 } }).png().toBuffer();
  fs.writeFileSync(file, png);
  fs.writeFileSync(path.join(root, 'public/cards', c.region, `${c.id}.png`), png);
  n++;
}
console.log(`rebuilt ${n} cards (${art} with remastered art)`);
if (retexted.length) execFileSync(process.execPath, [path.join(root, 'scripts/retext-cards.mjs'), ...retexted], { stdio: 'inherit' });
