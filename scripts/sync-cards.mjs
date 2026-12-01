// Copies the rendered card PNGs from ../Prototype (and the card back) into public/ so the app can serve them.
// Re-run after updating card art: `npm run sync-cards`.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../../Prototype');
const dest = path.resolve(here, '../public/cards');
fs.mkdirSync(dest, { recursive: true });
let n = 0;
for (const region of fs.readdirSync(src)) {
  const dir = path.join(src, region);
  if (!fs.statSync(dir).isDirectory()) continue;
  fs.mkdirSync(path.join(dest, region), { recursive: true });
  for (const f of fs.readdirSync(dir)) {
    if (!f.toLowerCase().endsWith('.png')) continue;
    fs.copyFileSync(path.join(dir, f), path.join(dest, region, f));
    n++;
  }
}
fs.copyFileSync(path.resolve(here, '../../Frames/CardBack.png'), path.join(dest, 'CardBack.png'));
console.log(`Synced ${n} card images + card back to public/cards`);
