// Estimates a depth map for every scene (public/regions/<Region>/s<i>.png) with Depth Anything V2 (small),
// written as 8-bit grayscale PNGs to scripts/out/depth/<Region>-<i>.png at the scene's own size.
// Brighter = nearer. Only needed when scene art changes: npm run build-depth
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { pipeline, RawImage } from '@huggingface/transformers';

const only = process.argv.slice(2);
const outDir = 'scripts/out/depth';
fs.mkdirSync(outDir, { recursive: true });
const depth = await pipeline('depth-estimation', 'onnx-community/depth-anything-v2-small', { dtype: 'fp32' });

for (const region of fs.readdirSync('public/regions')) {
  for (const f of fs.readdirSync(path.join('public/regions', region)).filter((x) => /^s\d+\.png$/.test(x))) {
    const id = `${region}-${f.match(/\d+/)[0]}`;
    if (only.length && !only.includes(id)) continue;
    const file = path.join('public/regions', region, f);
    const meta = await sharp(file).metadata();
    const img = await RawImage.read(file);
    const { depth: d } = await depth(img);
    // Back to the scene's size (the model works at its own resolution).
    const buf = await sharp(Buffer.from(d.data), { raw: { width: d.width, height: d.height, channels: 1 } })
      .resize(meta.width, meta.height, { kernel: 'linear' }).png().toBuffer();
    fs.writeFileSync(path.join(outDir, `${id}.png`), buf);
    console.log(id);
  }
}
