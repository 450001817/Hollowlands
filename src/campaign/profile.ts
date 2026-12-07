import { readItem, writeItem } from '../storage';
// The player's Soul Mage: a custom-made, withered sorcerer (see the character creator), kept in the browser.
// Sprites are layered at runtime from the kit in public/chars (src/ui/character.ts).

export type Sex = 'm' | 'f';
/** A Soul Mage's appearance: indices into the option lists below. */
export interface Look { sex: Sex; skin: number; hair: number; hairColor: number; face: number; robe: number }

/** A colour ramp, darkest to lightest. */
export type Ramp = string[];
export const SKINS: { name: string; ramp: Ramp }[] = [
  { name: 'Ashen', ramp: ['#2a2426', '#4a4044', '#6d6266', '#948a8b', '#b9b0ab'] },
  { name: 'Parchment', ramp: ['#2e2218', '#55402c', '#80654a', '#a88d6c', '#cdb595'] },
  { name: 'Umber', ramp: ['#1f140f', '#3b271c', '#5a3c2b', '#7b5540', '#9b7058'] },
  { name: 'Grave-blue', ramp: ['#1a2029', '#2f3a48', '#4a5868', '#6c7c8b', '#93a1ad'] },
  { name: 'Bloodless', ramp: ['#2b2427', '#55484c', '#83767a', '#b0a5a6', '#d8d0cd'] },
  { name: 'Sallow', ramp: ['#1f2216', '#3c4128', '#5d6340', '#82875e', '#a8ab82'] },
  { name: 'Charcoal', ramp: ['#0f0c0c', '#1f1918', '#332a27', '#4a3e39', '#64554e'] },
  { name: 'Jaundiced', ramp: ['#2a2210', '#50411d', '#7a6430', '#a48a48', '#c9ae6a'] },
];
export const HAIR_COLORS: { name: string; ramp: Ramp }[] = [
  { name: 'Bone white', ramp: ['#3d3a38', '#6e6a64', '#a39d93', '#cfc8bb', '#ece6da'] },
  { name: 'Ash grey', ramp: ['#1d1c1e', '#3a393d', '#5c5b60', '#828187', '#a9a8ad'] },
  { name: 'Grave black', ramp: ['#0b0a0d', '#17151b', '#26232c', '#38343f', '#4d4856'] },
  { name: 'Dried blood', ramp: ['#1e0909', '#3d1210', '#5e1d17', '#80301f', '#a14a2f'] },
  { name: 'Faded rust', ramp: ['#2a170d', '#4d2c18', '#734424', '#996135', '#bb8250'] },
  { name: 'Witch violet', ramp: ['#160d22', '#2c1945', '#46296a', '#653d91', '#8a58b8'] },
  { name: 'Moss green', ramp: ['#0e160c', '#1f2e19', '#334a28', '#4c683a', '#6a8a52'] },
  { name: 'Frost blue', ramp: ['#141c26', '#2a3a4d', '#45607a', '#6d8ea8', '#9fbfd4'] },
  { name: 'Bleached straw', ramp: ['#2e281a', '#5a4f33', '#8a7b52', '#b5a575', '#dccd9c'] },
];
export const HAIRS: Record<Sex, string[]> = {
  m: ['Bald', 'Thin wisps', 'Long and lank', 'Matted braid', 'Topknot', 'Tangled mane', 'Twin braids', 'Ragged crop', 'Dreadlocks', 'Shaved crest'],
  f: ['Shorn', 'Thin wisps', 'Long and lank', 'Matted braid', 'Topknot', 'Tangled mane', 'Twin braids', 'Ragged crop', 'Dreadlocks', 'Shaved crest'],
};
/** The hairstyles offered (indices into HAIRS and the art kit). Topknot (4) and Twin braids (6) are withdrawn for now. */
export const HAIR_CHOICES = [0, 1, 2, 3, 5, 7, 8, 9];
/** What a withdrawn hairstyle shows as, for characters made before it was withdrawn. */
const HAIR_STANDIN: Record<number, number> = { 4: 2, 6: 3 };
export const hairShown = (hair: number) => HAIR_STANDIN[hair] ?? hair;
export const FACES: Record<Sex, string[]> = {
  m: ['Hollow-eyed', 'Scarred', 'Sewn eye', 'Rune-branded', 'Ash-painted', 'Blood tears', 'Milk-blind', 'Grave coin', 'Black veins'],
  f: ['Hollow-eyed', 'Scarred', 'Sewn eye', 'Rune-branded', 'Ash-painted', 'Blood tears', 'Milk-blind', 'Grave coin', 'Black veins'],
};
export const ROBES: string[] = ['Tattered grey', 'Bone shaman', 'Blood cultist', 'Frost mantle', 'Drowned shroud', 'Thorn vestment', 'Ember-scorched', "Gravedigger's burlap", 'Fallen priest', 'Raven mantle'];

export const DEFAULT_LOOK: Look = { sex: 'm', skin: 0, hair: 1, hairColor: 0, face: 0, robe: 0 };

/** A random look (bots), from any source of numbers in [0, 1). */
export function randomLook(rand: () => number): Look {
  const pick = (n: number) => Math.floor(rand() * n);
  const sex: Sex = rand() < 0.5 ? 'm' : 'f';
  return { sex, skin: pick(SKINS.length), hair: HAIR_CHOICES[pick(HAIR_CHOICES.length)], hairColor: pick(HAIR_COLORS.length), face: pick(FACES[sex].length), robe: pick(ROBES.length) };
}
/** A look that always comes out the same for a given number (seat-based bots in old saves). */
export function lookFor(n: number): Look {
  let s = (n * 2654435761) >>> 0;
  return randomLook(() => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; });
}

export interface Profile { name: string; look: Look; loreSeen: boolean }
const KEY = 'hollowlands.profile.v2';
export function loadProfile(): Profile | null {
  try {
    const p = JSON.parse(readItem(KEY) ?? 'null');
    return p && p.look ? p : null;
  } catch { return null; }
}
export function saveProfile(p: Profile) {
  writeItem(KEY, JSON.stringify(p));
}
export const playerLook = () => loadProfile()?.look ?? DEFAULT_LOOK;
