// Checks every scene's standing spots (src/campaign/scene-layout.json) against how the game draws them:
// sprites clipped by the scene's edges, sprites over a path button (which sits above them, so they can't be clicked
// there and hide the path), spots crowding each other, and feet off the ground (from the depth maps).
//   node scripts/check-scene-spots.mjs [--json]
import fs from 'fs';
import sharp from 'sharp';

const SCENE_W = 458, SCENE_H = 256;
const layout = JSON.parse(fs.readFileSync('src/campaign/scene-layout.json', 'utf8'));
const worldSrc = fs.readFileSync('src/campaign/world.ts', 'utf8');
const UP = [...worldSrc.matchAll(/UP_LINKS: \[number, number\]\[\] = (\[[^;]+\]);/g)][0][1];
const upLinks = JSON.parse(UP);
const ups = new Set(upLinks.map(([lo]) => lo)), downs = new Set(upLinks.map(([, hi]) => hi));
// Path buttons, in % of the scene (src/ui/campaign.css: .path-left/right/up/down).
const ZONES = { left: [0, 58, 8, 98], right: [92, 58, 100, 98], up: [43, 42, 57, 60], down: [43, 62, 57, 76] };
// Worst-case bodies: a large hollow on a creature spot (huge ones are rarer and get shrunk by spreadOut), an
// interactable at its full 68px.
const BODY = { creatures: 92, scenarios: 68 };
const ASPECT = 0.9; // a typical sprite's width / height

const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const issues = [];
let checked = 0;
for (const [id, l] of Object.entries(layout)) {
  const idx = +id.slice(id.lastIndexOf('-') + 1);
  const exits = ['left', 'right', ...(ups.has(idx) ? ['up'] : []), ...(downs.has(idx) ? ['down'] : [])];
  const depth = await sharp(`scripts/out/depth/${id}.png`).resize(SCENE_W, SCENE_H).greyscale().raw().toBuffer();
  const boxes = [];
  // The game spreads everything out sideways (spreadOut in CampaignScreen.tsx) before drawing: do the same here.
  const items = [];
  for (const kind of ['creatures', 'scenarios']) l[kind].forEach((s, k) => items.push({ kind, k, s, w: (BODY[kind] * s.scale * ASPECT / SCENE_W) * 100, h: (BODY[kind] * s.scale / SCENE_H) * 100 }));
  const GAP = 1.5, EDGE = 9;
  const list = items.map((it) => ({ ...it, x: it.s.x }));
  const sameRow = (a, b) => Math.min(a.s.y, b.s.y) - Math.max(a.s.y - a.h, b.s.y - b.h) > 0.35 * Math.min(a.h, b.h);
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = list[i].x <= list[j].x ? [list[i], list[j]] : [list[j], list[i]];
      if (!sameRow(a, b)) continue;
      const o = a.x + a.w / 2 + GAP - (b.x - b.w / 2);
      if (o > 0.01) { a.x -= o / 2; b.x += o / 2; moved = true; }
    }
    for (const it of list) it.x = Math.min(100 - EDGE - it.w / 2, Math.max(EDGE + it.w / 2, it.x));
    if (!moved) break;
  }
  for (const { kind, k, s: s0, x } of list) {
    const s = { ...s0, x };
    checked++;
    const hPct = (BODY[kind] * s.scale / SCENE_H) * 100, wPct = (BODY[kind] * s.scale * ASPECT / SCENE_W) * 100;
    const box = [s.x - wPct / 2, s.y - hPct, s.x + wPct / 2, s.y];
    const tag = `${id} ${kind[0]}${k}`;
    if (box[1] < 1) issues.push({ tag, kind: 'clipped-top', box });
    if (box[0] < 0 || box[2] > 100 || box[3] > 99.5) issues.push({ tag, kind: 'clipped-edge', box });
    for (const e of exits) {
      const z = ZONES[e];
      const o = overlap(box, z) / ((z[2] - z[0]) * (z[3] - z[1]));
      if (o > 0.12) issues.push({ tag, kind: `covers-${e}-path`, amount: +o.toFixed(2) });
    }
    // Feet on the ground: the depth under the feet should match the ground at that height (not sky, not a wall).
    const fx = Math.round(s.x / 100 * SCENE_W), fy = Math.min(SCENE_H - 1, Math.round(s.y / 100 * SCENE_H));
    const row = [];
    for (let x = Math.round(SCENE_W * 0.2); x < SCENE_W * 0.8; x++) row.push(depth[fy * SCENE_W + x]);
    row.sort((a, b) => a - b);
    const off = Math.abs(depth[fy * SCENE_W + fx] - row[row.length >> 1]);
    if (off > 28) issues.push({ tag, kind: 'feet-off-ground', amount: off });
    boxes.push({ tag, box });
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].box, b = boxes[j].box;
    const o = overlap(a, b) / Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]));
    if (o > 0.45) issues.push({ tag: `${boxes[i].tag} + ${boxes[j].tag.split(' ')[1]}`, kind: 'crowded', amount: +o.toFixed(2) });
  }
}
const byKind = {};
for (const i of issues) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
if (process.argv.includes('--json')) console.log(JSON.stringify(issues, null, 1));
else for (const i of issues) console.log(i.tag.padEnd(24), i.kind, i.amount ?? '');
console.log(`${checked} spots in ${Object.keys(layout).length} scenes:`, Object.keys(byKind).length ? JSON.stringify(byKind) : 'no issues');
