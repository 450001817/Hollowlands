// From each scene's depth map (scripts/out/depth, see build-depth.mjs), picks the spots where creatures and
// interactables stand, and cuts a foreground layer per spot: the scene pixels nearer than that spot (tree trunks,
// rocks, grass), drawn over whatever stands there so it sits *inside* the scene.
// Writes public/layers/<scene>-<k>.png and src/campaign/scene-layout.json. Run: npm run build-scene-layers
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const W = 458, H = 256;
const NEAR_MARGIN = 10; // depth levels a pixel must be nearer than the spot to cover it
fs.mkdirSync('public/layers', { recursive: true });

/** Where we'd like things to stand, as fractions of the scene: [x, feetY]. The search nudges each to real ground. */
const WANT = {
  creatures: [[0.50, 0.90], [0.31, 0.80], [0.66, 0.72]],
  scenarios: [[0.16, 0.92], [0.85, 0.92]],
};
/** Scenes with a path climbing up or leading down a tier keep the middle clear: hollows stand either side of it. */
const WANT_FORK = {
  creatures: [[0.68, 0.90], [0.30, 0.80], [0.80, 0.70]],
  scenarios: WANT.scenarios,
};
// Which scenes have those paths (src/campaign/world.ts UP_LINKS: [lower scene, higher scene]).
const UP_LINKS = JSON.parse(fs.readFileSync('src/campaign/world.ts', 'utf8').match(/UP_LINKS: \[number, number\]\[\] = (\[[^;]+\]);/)[1]);
const FORK_UP = new Set(UP_LINKS.map(([lo]) => lo)), FORK_DOWN = new Set(UP_LINKS.map(([, hi]) => hi));
/** Path buttons in % of the scene (src/ui/campaign.css .path-up / .path-down), the side margin the game keeps
 *  clear of the left/right path arrows (spreadOut's EDGE), and worst-case sizes: a large hollow, a full-size interactable. */
const ZONES = { up: [43, 42, 57, 60], down: [43, 62, 57, 76] };
const EDGE = 9, ASPECT = 0.9;
const BODY = { creatures: 92, scenarios: 68 };
/** Perspective: how big something standing at this height of the scene appears (1 = front of the path). */
const scaleAt = (fy) => Math.max(0.38, Math.min(1.05, (fy - 0.5) / (0.9 - 0.5)));

async function readGray(file) {
  const { data, info } = await sharp(file).resize(W, H).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}

async function build(id) {
  const [region, idx] = [id.slice(0, id.lastIndexOf('-')), id.slice(id.lastIndexOf('-') + 1)];
  const D = await readGray(`scripts/out/depth/${id}.png`);
  const scene = await sharp(`public/regions/${region}/s${idx}.png`).resize(W, H).ensureAlpha().raw().toBuffer();
  const d = (x, y) => D.data[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))];
  // The ground's depth in each row: the median across the middle of the scene, where open ground dominates.
  const ground = [];
  for (let y = 0; y < H; y++) {
    const row = [];
    for (let x = Math.round(W * 0.2); x < W * 0.8; x++) row.push(d(x, y));
    row.sort((a, b) => a - b);
    ground.push(row[row.length >> 1]);
  }
  /** How well (x, y) works as a place to stand: open ground at the feet, nothing much nearer just above. */
  const score = (x, y) => {
    let s = 0;
    for (let dx = -4; dx <= 4; dx++) s -= Math.abs(d(x + dx, y) - ground[y]);
    for (let dy = 2; dy <= 14; dy += 3) for (let dx = -6; dx <= 6; dx += 3) if (d(x + dx, y - dy) > ground[y] + NEAR_MARGIN) s -= 6;
    return s;
  };
  const idxN = +idx;
  const exits = [...(FORK_UP.has(idxN) ? ['up'] : []), ...(FORK_DOWN.has(idxN) ? ['down'] : [])];
  /** Boxes of what has been placed so far ([x0, y0, x1, y1] in %): later spots keep clear of them. */
  const taken = [];
  const boxAt = (x, y, body) => {
    const s = scaleAt(y / H), hPct = (body * s / H) * 100, wPct = (body * s * ASPECT / W) * 100;
    const cx = (x / W) * 100, fy = (y / H) * 100;
    return [cx - wPct / 2, fy - hPct, cx + wPct / 2, fy];
  };
  /** Would something this tall, standing at (x, y), sit clear of the edges, the path buttons and everything placed? */
  const clear = (x, y, body) => {
    const box = boxAt(x, y, body);
    if (box[0] < EDGE || box[2] > 100 - EDGE) return false; // the game would have to nudge it sideways
    // Anything sharing the same stretch of ground (not just standing behind) must not overlap it.
    for (const t of taken) {
      const rows = Math.min(box[3], t[3]) - Math.max(box[1], t[1]);
      const cols = Math.min(box[2], t[2]) - Math.max(box[0], t[0]);
      if (rows > 0.35 * Math.min(box[3] - box[1], t[3] - t[1]) && cols > -1.5) return false;
    }
    return exits.every((e) => {
      const z = ZONES[e];
      const o = Math.max(0, Math.min(box[2], z[2]) - Math.max(box[0], z[0])) * Math.max(0, Math.min(box[3], z[3]) - Math.max(box[1], z[1]));
      return o / ((z[2] - z[0]) * (z[3] - z[1])) <= 0.08;
    });
  };
  /** How much of something this tall standing at (x, y) the scenery in front of it would hide (0–1). */
  const hidden = (x, y, body) => {
    const s = scaleAt(y / H), h = Math.round(body * s), w = Math.round(body * s * ASPECT);
    let near = 0, all = 0;
    for (let dy = 2; dy < h; dy += 3) for (let dx = -w / 2; dx <= w / 2; dx += 3) {
      all++;
      if (d(Math.round(x + dx), y - dy) > ground[y] + NEAR_MARGIN) near++;
    }
    return all ? near / all : 0;
  };
  const spots = (wants, xRange, body) => wants.map(([fx, fy]) => {
    let best = null;
    for (const range of [xRange, xRange * 2, xRange * 3.5]) { // widen the search if nothing nearby is clear
      for (let x = Math.round((fx - range) * W); x <= (fx + range) * W; x += 2) {
        for (let y = Math.round((fy - 0.03) * H); y <= Math.min(H - 6, (fy + 0.03) * H); y += 2) {
          if (!clear(x, y, body)) continue;
          const sc = score(x, y) - Math.abs(x - fx * W) * 0.15 - hidden(x, y, body) * 60;
          if (!best || sc > best.sc) best = { x, y, sc };
        }
      }
      if (best) break;
    }
    const p = best ?? { x: Math.round(fx * W), y: Math.round(fy * H), sc: 0 };
    taken.push(boxAt(p.x, p.y, body));
    return p;
  });
  const want = exits.length ? WANT_FORK : WANT;
  // Interactables first (they stand at the front corners), then the hollows around them.
  const scen = spots(want.scenarios, 0.05, BODY.scenarios);
  const placed = { creatures: spots(want.creatures, 0.07, BODY.creatures), scenarios: scen };

  const out = {};
  let k = 0;
  for (const kind of ['creatures', 'scenarios']) {
    out[kind] = [];
    for (const p of placed[kind]) {
      const fy = p.y / H;
      const depth = ground[p.y];
      // Foreground layer: scene pixels nearer than this spot, in the box a sprite standing here could occupy.
      const box = { x0: Math.max(0, p.x - 90), x1: Math.min(W, p.x + 90), y0: Math.max(0, p.y - 130), y1: Math.min(H, p.y + 4) };
      const bw = box.x1 - box.x0, bh = box.y1 - box.y0;
      const buf = Buffer.alloc(bw * bh * 4);
      let any = 0;
      for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) {
        if (d(x, y) <= depth + NEAR_MARGIN || y >= p.y) continue; // only what's in front of, and above, the feet
        const si = (y * W + x) * 4, bi = ((y - box.y0) * bw + (x - box.x0)) * 4;
        scene.copy(buf, bi, si, si + 4);
        any++;
      }
      let layer = null;
      if (any > 20) {
        layer = { src: `layers/${id}-${k}.png`, x: (box.x0 / W) * 100, y: (box.y0 / H) * 100, w: (bw / W) * 100, h: (bh / H) * 100 };
        await sharp(buf, { raw: { width: bw, height: bh, channels: 4 } }).png({ compressionLevel: 9, palette: true }).toFile(path.join('public', layer.src));
      }
      out[kind].push({ x: +((p.x / W) * 100).toFixed(2), y: +(fy * 100).toFixed(2), scale: +scaleAt(fy).toFixed(3), depth, layer });
      k++;
    }
  }
  return out;
}

const ids = fs.readdirSync('scripts/out/depth').map((f) => f.replace(/\.png$/, '')).sort();
const layout = {};
for (const id of ids) layout[id] = await build(id);
fs.writeFileSync('src/campaign/scene-layout.json', JSON.stringify(layout) + '\n');
console.log(`${ids.length} scenes laid out`);
