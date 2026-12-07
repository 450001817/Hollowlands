// Dev page for the rig kit (/rig-preview.html): every robe, hairstyle and face on both bodies, and every pose, drawn
// through the same code the game uses (src/ui/character.ts).
import { FACES, HAIRS, HAIR_CHOICES, ROBES, type Look } from '../campaign/profile';
import { drawLook, loadKit } from '../ui/character';
import { OUT_H, OUT_W, POSES, type PoseName } from './rig';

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
for (const sex of ['m', 'f'] as const) {
  const look: Look = { sex, skin, hair: 2, hairColor, face: 0, robe: 2 };
  row(`${sex === 'm' ? 'Male' : 'Female'}: robes`, ROBES.map((n, robe) => figure({ ...look, robe }, 'idle', n)));
  row(`${sex === 'm' ? 'Male' : 'Female'}: hair`, HAIR_CHOICES.map((hair) => figure({ ...look, hair, robe: 0 }, 'idle', HAIRS[sex][hair])));
  row(`${sex === 'm' ? 'Male' : 'Female'}: faces`, FACES[sex].map((n, face) => figure({ ...look, face, hair: 0, robe: 4 }, 'idle', n)));
  row(`${sex === 'm' ? 'Male' : 'Female'}: poses`, (Object.keys(POSES) as PoseName[]).map((p) => figure({ ...look, robe: 3, hair: 3, face: 3 }, p, p))
    .concat(figure({ ...look, robe: 3, hair: 3, face: 3 }, 'cast', 'soul', true)));
}
