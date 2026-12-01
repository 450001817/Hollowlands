// Fills light borders left around remastered card illustrations by mirroring the art just inside each border outward,
// so the scene's own texture continues to the edge. Each file is backed up to scripts/out/remaster/before-fill/ first.
//   node scripts/fill-borders.mjs <file>:<top>,<bottom>,<left>,<right> ...
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

fs.mkdirSync('scripts/out/remaster/before-fill', { recursive: true });
for (const arg of process.argv.slice(2)) {
  const [file, spec] = arg.split(':');
  const [t, b, l, r] = spec.split(',').map(Number);
  const backup = path.join('scripts/out/remaster/before-fill', path.basename(file));
  if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
  const { data, info } = await sharp(backup).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const px = Buffer.from(data);
  const copy = (sx, sy, dx, dy) => { const s = (sy * W + sx) * 4, d = (dy * W + dx) * 4; px[d] = px[s]; px[d + 1] = px[s + 1]; px[d + 2] = px[s + 2]; px[d + 3] = px[s + 3]; };
  // Rows first (top and bottom), mirrored about the border's inner edge; then columns, which also fixes the corners.
  for (let k = 0; k < t; k++) for (let x = 0; x < W; x++) copy(x, 2 * t - 1 - k, x, k);
  for (let k = 0; k < b; k++) for (let x = 0; x < W; x++) copy(x, H - 2 * b + k, x, H - 1 - k);
  for (let k = 0; k < l; k++) for (let y = 0; y < H; y++) copy(2 * l - 1 - k, y, k, y);
  for (let k = 0; k < r; k++) for (let y = 0; y < H; y++) copy(W - 2 * r + k, y, W - 1 - k, y);
  await sharp(px, { raw: { width: W, height: H, channels: 4 } }).png().toFile(file);
  console.log('filled', path.basename(file), spec);
}
