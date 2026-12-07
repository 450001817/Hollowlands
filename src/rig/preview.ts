// Dev page for the rig kit (/rig-preview.html): every robe, hairstyle and face on both bodies, and every pose, drawn
// through the same code the game uses (src/ui/character.ts).
import { FACES, HAIRS, HAIR_CHOICES, ROBES, type Look } from '../campaign/profile';
import { drawLook, loadKit } from '../ui/character';
import { blend, OUT_H, OUT_W, OX, OY, POSES, type Pose, type PoseName } from './rig';

await loadKit();
const root = document.getElementById('sheet')!;
const params = new URLSearchParams(location.search);
const skin = +(params.get('skin') ?? 0), hairColor = +(params.get('hc') ?? 2);

function figure(look: Look, pose: PoseName, label: string, soul = false) {
  const f = document.createElement('figure'), c = document.createElement('canvas');
  c.width = OUT_W; c.height = OUT_H;
  drawLook(c.getContext('2d', { willReadFrequently: true })!, look, POSES[pose], soul);
  const cap = document.createElement('figcaption'); cap.textContent = label;
  f.append(c, cap);
  return f;
}
function row(title: string, figs: HTMLElement[]) {
  const h = document.createElement('h4'); h.textContent = title;
  const r = document.createElement('div'); r.className = 'strip'; r.append(...figs);
  root.append(h, r);
}
// ?heads=m|f: every hairstyle and face mark as enlarged head close-ups.
function head(look: Look, label: string, pose: Pose = POSES.idle, box = [OX + 38, OY + 8, 52, 44], z = 6) {
  const src = document.createElement('canvas');
  src.width = OUT_W; src.height = OUT_H;
  drawLook(src.getContext('2d', { willReadFrequently: true })!, look, pose, false);
  const [x, y, w, h] = box;
  const f = document.createElement('figure'), c = document.createElement('canvas');
  c.width = w * z; c.height = h * z;
  c.style.cssText = `width:${w * z}px !important;height:${h * z}px !important`;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, x, y, w, h, 0, 0, w * z, h * z);
  const cap = document.createElement('figcaption'); cap.textContent = label;
  f.append(c, cap);
  return f;
}
// ?hinge=m|f: the right shoulder and elbow close up, swept through their range, to check the joints' seams.
// ?robes=m|f: every robe on the body, full length and enlarged, to check how each fits the body under it.
if (params.has('robes')) {
  const sex = (params.get('robes') || 'm') as 'm' | 'f';
  const pose = (params.get('pose') || 'idle') as PoseName;
  row('robes', ROBES.map((n, robe) => head({ sex, skin, hair: 0, hairColor, face: 0, robe }, n, POSES[pose], [OX + 26, OY + 26, 76, 102], 3)));
} else
if (params.has('hinge')) {
  const sex = (params.get('hinge') || 'm') as 'm' | 'f';
  const look: Look = { sex, skin, hair: 0, hairColor, face: 0, robe: +(params.get('robe') ?? 0) };
  const box = [OX + 60, OY + 14, 50, 50];
  const at = (s: number, e: number): Pose => ({ ...POSES.idle, R: { s, e, w: 0, h: 'rest' } });
  row('shoulder (elbow straight)', [0, 20, 45, 70, 90, 120, 150].map((a) => head(look, `${a}°`, at(a, 0), box, 5)));
  row('elbow (shoulder at 60°)', [-40, -20, 0, 30, 60, 90].map((a) => head(look, `${a}°`, at(60, a), box, 5)));
} else
if (params.has('heads')) {
  const sex = (params.get('heads') || 'm') as 'm' | 'f';
  const look: Look = { sex, skin, hair: 0, hairColor, face: 0, robe: +(params.get('robe') ?? 0) };
  row('hair', HAIR_CHOICES.map((hair) => head({ ...look, hair }, HAIRS[sex][hair])));
  row('faces', FACES[sex].map((n, face) => head({ ...look, face }, n)));
} else
// ?fit=m|f: every robe (rows) in every pose (columns), with a hairstyle and face mark, to check how clothes move.
if (params.has('fit')) {
  const sex = (params.get('fit') || 'm') as 'm' | 'f';
  const css = document.createElement('style');
  const px = +(params.get('px') ?? 200);
  css.textContent = `canvas { width: ${px}px !important; height: ${Math.round(px * 0.95)}px !important; } h4 { margin: 2px 0; }`;
  document.head.append(css);
  ROBES.forEach((name, robe) => {
    const look: Look = { sex, skin, hair: [3, 6, 4, 1, 0, 2, 5][robe], hairColor, face: robe % 6, robe };
    row(name, (Object.keys(POSES) as PoseName[]).map((p) => figure(look, p, p)));
  });
} else
// ?joints: every pose and the frames between idle and it, enlarged, to check the joints for gaps and wobble.
if (params.has('joints')) {
  document.body.style.setProperty('--z', '4');
  const css = document.createElement('style');
  const px = +(params.get('px') ?? 300);
  css.textContent = `canvas { width: ${px}px !important; height: ${Math.round(px * 0.95)}px !important; }`;
  document.head.append(css);
  const sex = (params.get('joints') || 'm') as 'm' | 'f';
  const look: Look = { sex, skin, hair: +(params.get('hair') ?? 0), hairColor, face: +(params.get('face') ?? 0), robe: +(params.get('robe') ?? 0) };
  const only = params.get('pose');
  for (const p of (only ? [only] : ['cast', 'point', 'hit', 'victory', 'defeat']) as PoseName[]) {
    row(`${p}: idle → ${p} (animation frames)`, [0.17, 0.33, 0.5, 0.67, 1].map((t) => {
      const f = document.createElement('figure'), c = document.createElement('canvas');
      c.width = OUT_W; c.height = OUT_H;
      drawLook(c.getContext('2d', { willReadFrequently: true })!, look, blend(POSES.idle, POSES[p], t), false);
      const cap = document.createElement('figcaption'); cap.textContent = `${Math.round(t * 100)}%`;
      f.append(c, cap);
      return f;
    }));
  }
} else
for (const sex of ['m', 'f'] as const) {
  const look: Look = { sex, skin, hair: 2, hairColor, face: 0, robe: 2 };
  row(`${sex === 'm' ? 'Male' : 'Female'}: robes`, ROBES.map((n, robe) => figure({ ...look, robe }, 'idle', n)));
  row(`${sex === 'm' ? 'Male' : 'Female'}: hair`, HAIR_CHOICES.map((hair) => figure({ ...look, hair, robe: 0 }, 'idle', HAIRS[sex][hair])));
  row(`${sex === 'm' ? 'Male' : 'Female'}: faces`, FACES[sex].map((n, face) => figure({ ...look, face, hair: 0, robe: 4 }, 'idle', n)));
  row(`${sex === 'm' ? 'Male' : 'Female'}: poses`, (Object.keys(POSES) as PoseName[]).map((p) => figure({ ...look, robe: 3, hair: 3, face: 3 }, p, p))
    .concat(figure({ ...look, robe: 3, hair: 3, face: 3 }, 'cast', 'soul', true)));
}
