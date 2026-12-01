// The world: 15 landscape scenes per region in three tiers, climbing toward the region's heart.
//   Tier 1 (scenes 0-7): the outer ring, linking every region's edge to the next. Runs start here.
//   Tier 2 (scenes 8-11): deeper in; its ends cross to the opposite region's tier 2.
//   Tier 3 (scenes 12-14): the summit; its ends cross to the opposite region's tier 3.
// Every scene has paths leaving its left and right edges. Paths winding into the distance (the forks drawn in
// scenes 2, 5, 9, 11 and 12) climb a tier up or lead back down. Higher tiers cost more to cross and hold rarer hollows.
// This file is plain data (no imports) so scripts can read it with `node` too.

export type WorldRegion = 'Bloodflats' | 'DarkForest' | 'Peaks' | 'Vast';
export type Exit = 'left' | 'right' | 'up' | 'down';
export type Tier = 1 | 2 | 3;
export interface Scene {
  id: string; // e.g. "DarkForest-3"
  region: WorldRegion;
  index: number;
  /** How deep into the region: 1 (outer ring) to 3 (summit). */
  tier: Tier;
  subject: string;
  /** The region this scene's left / right edge blends into, if it's a border scene. */
  borderLeft?: WorldRegion;
  borderRight?: WorldRegion;
  exits: Partial<Record<Exit, string>>; // exit → scene id
  /** Art file, relative to public/. */
  img: string;
}

export const WORLD_REGIONS: WorldRegion[] = ['Bloodflats', 'DarkForest', 'Peaks', 'Vast'];
/** Ring order: each region's scene 7 (right edge) leads into the next region's scene 0 (left edge). */
const NEXT: Record<WorldRegion, WorldRegion> = { Bloodflats: 'DarkForest', DarkForest: 'Peaks', Peaks: 'Vast', Vast: 'Bloodflats' };
/** Across the map: scene 14 (right edge) leads into the opposite region's scene 8 (left edge). */
const OPPOSITE: Record<WorldRegion, WorldRegion> = { Bloodflats: 'Peaks', Peaks: 'Bloodflats', DarkForest: 'Vast', Vast: 'DarkForest' };
const PREV = Object.fromEntries(Object.entries(NEXT).map(([a, b]) => [b, a])) as Record<WorldRegion, WorldRegion>;
/** Paths into the distance: [lower scene, higher scene] within a region. */
const UP_LINKS: [number, number][] = [[2, 9], [5, 11], [9, 12]];
/** Scenes whose art shows a fork winding into the distance. */
const FORK_SCENES = new Set([2, 4, 5, 9, 11, 12]);
/** First and last scene of each tier. */
const TIER_SPAN: Record<Tier, [number, number]> = { 1: [0, 7], 2: [8, 11], 3: [12, 14] };
export const tierOfIndex = (i: number): Tier => (i <= 7 ? 1 : i <= 11 ? 2 : 3);
/** Where a soul arrives when it is sent to a region. */
export const ENTRY_SCENE = 3;

export const THEME: Record<WorldRegion, string> = {
  Bloodflats: 'The Bloodflats: blood-red salt flats under a crimson sky, cracked red earth, bleached bones, gothic ruins and spires on the horizon, dark red pools, a gloomy undead wasteland',
  DarkForest: 'The Dark Forest: a haunted forest of twisted black-green trees with hanging moss, violet mist between the trunks, faint glowing blue fungus and fireflies',
  Peaks: 'The Frozen Peaks: frozen mountains, deep snow, icy blue cliffs, frost-covered pine trees, a pale sky with a faint aurora',
  Vast: 'The Vast: a drowned coastline of black sand and dark foaming sea, misty overcast sky, jagged sea stacks, kelp and driftwood',
};
export const BORDER_LOOK: Record<WorldRegion, string> = {
  Bloodflats: 'blood-red salt flats scattered with bones',
  DarkForest: 'a dark twisted forest with violet mist',
  Peaks: 'snowy frozen mountains and icy rocks',
  Vast: 'a black-sand drowned coastline and dark sea',
};

const SUBJECTS: Record<WorldRegion, string[]> = {
  Bloodflats: [
    'the edge of the salt flats', 'a field of giant ribcages and bleached bones', 'a crumbling gothic chapel ruin with a broken bell tower',
    'a vast cracked red salt pan with a lone dead tree', 'a graveyard of tilted tombstones and rusted iron fences', 'steaming blood pools among jagged red rocks',
    'an old battlefield of rusted weapons and tattered war banners', 'the far edge of the salt flats', 'the cold edge of the salt flats',
    'a vampire castle on a distant cliff behind gnarled thorn bushes', 'a canyon of tall red rock pillars', 'an abandoned gallows beside a burnt village',
    'a stone circle around a blood-stained sacrificial altar', 'a sea of thorny crimson grass under a blood moon', 'a bone-strewn road out of the salt flats',
  ],
  DarkForest: [
    'the edge of the dark forest', 'a grove around a colossal hollow tree', 'a thicket draped in thick spider webs',
    'a fae glade with a ring of glowing mushrooms', 'a murky swamp edge with dead reeds and still black water', 'ancient stone ruins swallowed by roots',
    "a witch's crooked hut among the trees", 'the far edge of the dark forest', 'a misty forest edge',
    'a fallen giant log bridging a ravine', 'a dense tunnel of thorny brambles', 'a moonlit clearing with standing stones',
    'a rotting ancient tree with a face in its bark', 'a glowing pond covered in lily pads', 'a root-tangled trail out of the forest',
  ],
  Peaks: [
    'the foot of the frozen mountains', 'a snowy mountain pass between tall cliffs', 'a frozen waterfall over blue ice',
    'an abandoned stone watchtower in the snow', 'a goat-folk shrine with horned totems', 'the mouth of a glowing blue ice cave',
    'a wind-swept ridge under a green aurora', 'a snowy slope leading down out of the mountains', 'a thawing mountain foothill',
    'a frozen lake with cracked ice', 'the skeleton of a huge ancient dragon half buried in snow', 'a rope bridge over a deep icy chasm',
    'ancient carved rune pillars half buried in snow', 'a pine forest in a blizzard', 'a frozen road winding out of the peaks',
  ],
  Vast: [
    'the end of the black-sand beach', 'a shipwreck beached on black sand', 'tide pools among dark rocks',
    'a lighthouse on a rocky point', 'sea caves with crashing waves', 'a sunken ruined temple half underwater',
    'jagged sea stacks in heavy fog', 'the far end of the drowned coast', 'a misty stretch of coast',
    'a beach of giant whale bones', 'a kelp-choked lagoon', 'a crumbling sea wall and a drowned village',
    'a coral reef exposed at low tide', 'a cliff path above stormy waves', 'a shingle path leading inland from the sea',
  ],
};

export const sceneId = (r: WorldRegion, i: number) => `${r}-${i}`;

function buildWorld(): Record<string, Scene> {
  const w: Record<string, Scene> = {};
  for (const r of WORLD_REGIONS) {
    for (let i = 0; i < 15; i++) {
      w[sceneId(r, i)] = { id: sceneId(r, i), region: r, index: i, tier: tierOfIndex(i), subject: SUBJECTS[r][i], exits: {}, img: `regions/${r}/s${i}.png` };
    }
    // One left-to-right chain per tier.
    for (const [a, b] of Object.values(TIER_SPAN)) for (let i = a; i < b; i++) {
      w[sceneId(r, i)].exits.right = sceneId(r, i + 1);
      w[sceneId(r, i + 1)].exits.left = sceneId(r, i);
    }
    for (const [lo, hi] of UP_LINKS) { w[sceneId(r, lo)].exits.up = sceneId(r, hi); w[sceneId(r, hi)].exits.down = sceneId(r, lo); }
  }
  for (const r of WORLD_REGIONS) {
    const n = NEXT[r], o = OPPOSITE[r];
    const s7 = w[sceneId(r, 7)], n0 = w[sceneId(n, 0)];
    s7.exits.right = n0.id; s7.borderRight = n;
    n0.exits.left = s7.id; n0.borderLeft = r;
    // The ends of tiers 2 and 3 cross the island to the opposite region's same tier. Only the side painted as a border
    // counts as one (its art blends into the other region, and hollows from both turn up there): scene 8 at the start of
    // tier 2 and scene 14 at the end of tier 3. Scenes 11 and 12 are plain home ground that a crossing path leads from.
    w[sceneId(r, 11)].exits.right = sceneId(o, 8);
    w[sceneId(o, 8)].exits.left = sceneId(r, 11); w[sceneId(o, 8)].borderLeft = r;
    w[sceneId(r, 14)].exits.right = sceneId(o, 12); w[sceneId(r, 14)].borderRight = o;
    w[sceneId(o, 12)].exits.left = sceneId(r, 14);
  }
  void PREV;
  return w;
}

export const WORLD: Record<string, Scene> = buildWorld();
export const scenesOf = (r: WorldRegion) => Object.values(WORLD).filter((s) => s.region === r);

/** The PixelLab prompt for a scene's art. Keeping it here means the exits drawn always match the links above. */
export function scenePrompt(s: Scene): string {
  const parts = [
    'Side-view landscape pixel art game background with layered parallax depth, like a 2D adventure game scene.',
    `${THEME[s.region]}.`,
    `This scene: ${s.subject}.`,
  ];
  if (s.borderLeft) parts.push(`The left side of the scene gradually blends into ${BORDER_LOOK[s.borderLeft]}, as the land changes.`);
  if (s.borderRight) parts.push(`The right side of the scene gradually blends into ${BORDER_LOOK[s.borderRight]}, as the land changes.`);
  parts.push(
    `The bottom third is flat walkable ground with a worn path running across the whole scene from the left edge to the right edge${FORK_SCENES.has(s.index) ? ', and a second fork of the path winding back into the distance in the center of the scene' : ''}.`,
    'Plenty of open ground for characters and objects to stand on. Crisp detailed pixel art, no text, no characters, no creatures.',
  );
  return parts.join(' ');
}
