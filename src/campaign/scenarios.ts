// Interactables: the scenarios a soul stumbles into while exploring.
// They are the main source of new spell cards, and also hand out soul energy and skill points —
// or debuffs and losses. Some demand a kind of spell in your deck; some make you risk a creature from it.
import { getCard } from '../game/cards';
import type { WorldRegion } from './world';

/** Spell schools, used by trials that need "a fire spell" etc. */
export const SCHOOLS = {
  fire: { name: 'fire', ids: ['FireBlast', 'Meteor', 'Ablaze', 'LightningStrike', 'Ignite'] },
  frost: { name: 'frost', ids: ['Freeze', 'ArcticWind', 'SnowBlind', 'BuriedinSnow', 'PrimortialRune', 'AurorasGuidance'] },
  tide: { name: 'tide', ids: ['TidalWave', 'Whirlpool', 'Noyade', 'MorbidCuriosity', 'Bloat'] },
  blood: { name: 'blood', ids: ['Bloodboil', 'Bloodsurge', 'BludRitual', 'BindinBlood', 'Resummon', 'Emergence', 'SoulHarvest'] },
  ward: { name: 'warding', ids: ['Rebuke', 'SmiteTheMighty', 'Silence', 'Protection', 'Renewal', 'Pitfall'] },
  path: { name: 'travel', ids: ['Portal', 'Swiftness', 'Fevor', 'SurgeSummon', 'Enrage', 'Translocate'] },
  shadow: { name: 'shadow', ids: ['Enshroud', 'Stalk', 'ChokingVines', 'AcidPit', 'SoulTeather', 'AstralAwakening'] },
} as const;
export type School = keyof typeof SCHOOLS;
const exists = (id: string) => { try { getCard(id); return true; } catch { return false; } };
export const schoolSpells = (s: School): string[] => (SCHOOLS[s].ids as readonly string[]).filter(exists);

export type Debuff = 'hexed' | 'weary' | 'drained';
export const DEBUFFS: Record<Debuff, { name: string; text: string }> = {
  hexed: { name: 'Hexed', text: 'Binding costs 1 more soul for the rest of this run.' },
  weary: { name: 'Weary', text: 'Pathways cost 1 more soul for the rest of this run.' },
  drained: { name: 'Drained', text: 'Your next run starts with 2 less soul energy.' },
};

export type Reward =
  | { kind: 'soul'; n: number }
  | { kind: 'skill'; n: number }
  | { kind: 'spell'; school?: School } // a random spell (of a school, or of the region)
  | { kind: 'spellChoice'; n: number } // choose 1 of n spells
  | { kind: 'purge' } // remove a card from your deck
  | { kind: 'debuff'; debuff: Debuff }
  | { kind: 'loseSoul'; n: number }
  | { kind: 'loseCard' }; // a random card is lost from your deck

export type ScenarioKind =
  /** Pay soul, then choose a spell to add to your deck. */
  | { t: 'shrine'; cost: number; offer: number }
  /** Needs a spell of a school in your deck (it isn't used up). Without one you may force it, at a risk. */
  | { t: 'trial'; school: School; cost: number; win: Reward[]; forceChance: number; fail: Reward[] }
  /** Risk a creature from your deck against a creature revealed from this region. Lose and your creature is gone. */
  | { t: 'champion'; cost: number; bonus: number; win: Reward[] }
  /** Pay to search it; a weighted table of results, good and bad. */
  | { t: 'search'; cost: number; table: { w: number; text: string; out: Reward[] }[] }
  /** Stake soul energy for a chance to get double back. */
  | { t: 'gamble'; odds: number };

export interface ScenarioDef {
  id: string;
  name: string;
  region: WorldRegion;
  /** Shown before engaging. */
  intro: string;
  /** PixelLab prompt for its sprite (public/sprites/<id>.png). */
  sprite: string;
  kind: ScenarioKind;
}

const S = (region: WorldRegion, id: string, name: string, intro: string, sprite: string, kind: ScenarioKind): ScenarioDef =>
  ({ id, name, region, intro, sprite, kind });

export const SCENARIOS: ScenarioDef[] = [
  // ───────────── The Bloodflats ─────────────
  S('Bloodflats', 'CrimsonShrine', 'Crimson Shrine', 'A shrine of red salt, humming with old spellwork. Offer soul energy and it will teach you a working.',
    'a small gothic shrine carved from blood-red salt crystal with glowing red runes and a candle-lit niche', { t: 'shrine', cost: 2, offer: 3 }),
  S('Bloodflats', 'BloodAltar', 'Blood Altar', 'A blood-slick altar with a sealed reliquary. Only blood magic will open the seal.',
    'a stone sacrificial altar slick with blood, a sealed iron reliquary on top, bone candles', {
      t: 'trial', school: 'blood', cost: 1, win: [{ kind: 'spellChoice', n: 3 }, { kind: 'skill', n: 1 }], forceChance: 0.35, fail: [{ kind: 'loseSoul', n: 2 }],
    }),
  S('Bloodflats', 'Gallows', 'The Gallows Champion', 'A hanged knight drops from the gallows and draws a rusted blade. It demands a champion from your deck.',
    'a wooden gallows with a frayed noose and a rusted sword stuck in the ground beneath it', { t: 'champion', cost: 1, bonus: 1, win: [{ kind: 'skill', n: 1 }, { kind: 'soul', n: 2 }] }),
  S('Bloodflats', 'BonePile', 'Bone Pile', 'A heap of bones. Something glints underneath — or something waits.',
    'a heap of bleached bones and skulls with a faint glint of treasure underneath', {
      t: 'search', cost: 1, table: [
        { w: 3, text: 'Lingering souls rise from the bones and join you.', out: [{ kind: 'soul', n: 3 }] },
        { w: 2, text: 'You find a bone-scrawled grimoire page.', out: [{ kind: 'spell' }] },
        { w: 2, text: 'The bones curse whoever disturbs them.', out: [{ kind: 'debuff', debuff: 'hexed' }] },
        { w: 1, text: 'A skeletal hand drags one of your cards into the pile.', out: [{ kind: 'loseCard' }] },
      ],
    }),
  S('Bloodflats', 'TarPit', 'Tar Pit', 'A black pit of bubbling tar. Fortunes have sunk here.',
    'a bubbling pit of black tar with a skeletal arm and a half-sunk treasure chest', { t: 'gamble', odds: 0.45 }),
  S('Bloodflats', 'WarBanner', 'War Banner', 'A tattered banner of a fallen warband. Its oath still binds.',
    'a tattered red war banner on a pole planted in cracked earth, surrounded by broken spears', {
      t: 'search', cost: 1, table: [
        { w: 3, text: 'The warband\'s discipline settles into you.', out: [{ kind: 'skill', n: 1 }] },
        { w: 2, text: 'Its marching song steadies your soul.', out: [{ kind: 'soul', n: 2 }] },
        { w: 1, text: 'The dead march you in circles for hours.', out: [{ kind: 'debuff', debuff: 'weary' }] },
      ],
    }),

  // ───────────── The Dark Forest ─────────────
  S('DarkForest', 'MushroomRing', 'Mushroom Ring', 'A fae ring of glowing mushrooms. Step in, pay the toll, and learn a fae working.',
    'a ring of glowing blue mushrooms on mossy ground with sparkling fae dust', { t: 'shrine', cost: 2, offer: 3 }),
  S('DarkForest', 'WebbedShrine', 'Webbed Shrine', 'A shrine cocooned in silk so thick no blade can cut it. Only fire will clear it.',
    'a small stone shrine completely wrapped in thick white spider silk', {
      t: 'trial', school: 'fire', cost: 1, win: [{ kind: 'spellChoice', n: 3 }, { kind: 'soul', n: 2 }], forceChance: 0.3, fail: [{ kind: 'debuff', debuff: 'weary' }],
    }),
  S('DarkForest', 'SpiderNest', 'Spider Nest', 'Eyes glitter in the nest. Whatever lives here will fight one of your hollows for passage.',
    'a giant spider nest of web and egg sacs between two twisted roots', { t: 'champion', cost: 1, bonus: 0, win: [{ kind: 'skill', n: 1 }, { kind: 'spell' }] }),
  S('DarkForest', 'HollowStump', 'Hollow Stump', 'A rotten stump with a hollow big enough to crawl into.',
    'a huge rotten tree stump with a dark hollow opening and moss on top', {
      t: 'search', cost: 1, table: [
        { w: 3, text: 'A forgotten satchel of spell scrolls.', out: [{ kind: 'spell' }] },
        { w: 2, text: 'A sleeping wisp drifts into your soul.', out: [{ kind: 'soul', n: 2 }] },
        { w: 2, text: 'Something bites — and the wound saps you.', out: [{ kind: 'loseSoul', n: 2 }] },
      ],
    }),
  S('DarkForest', 'Cauldron', "Hag's Cauldron", 'A bubbling cauldron. Toss a card in and the brew will cleanse your deck, or worse.',
    'a black iron cauldron bubbling with glowing green brew over a small fire', {
      t: 'search', cost: 1, table: [
        { w: 3, text: 'The brew takes what you no longer need.', out: [{ kind: 'purge' }, { kind: 'skill', n: 1 }] },
        { w: 2, text: 'The fumes leave you hexed.', out: [{ kind: 'debuff', debuff: 'hexed' }] },
        { w: 1, text: 'The hag\'s recipe, scrawled on the lid.', out: [{ kind: 'spell', school: 'shadow' }] },
      ],
    }),
  S('DarkForest', 'WishingPool', 'Wishing Pool', 'A glowing pool. Drop soul energy in and make a wish.',
    'a small glowing turquoise pond ringed with stones and floating lily pads', { t: 'gamble', odds: 0.5 }),

  // ───────────── The Frozen Peaks ─────────────
  S('Peaks', 'RuneStone', 'Rune Stone', 'A standing stone carved with frost runes. Trace one with your soul to learn it.',
    'a tall standing stone carved with glowing blue frost runes, rimed with ice', { t: 'shrine', cost: 2, offer: 3 }),
  S('Peaks', 'FrozenStatue', 'Frozen Statue', 'A warrior frozen mid-stride. Thaw it with fire and it will repay you.',
    'a warrior statue encased in a block of blue ice', {
      t: 'trial', school: 'fire', cost: 1, win: [{ kind: 'skill', n: 2 }, { kind: 'soul', n: 2 }], forceChance: 0.25, fail: [{ kind: 'loseSoul', n: 2 }],
    }),
  S('Peaks', 'GoatTotem', 'Goat Totem', 'The goat-folk guard this totem. Their champion will face one of yours.',
    'a tall wooden totem pole topped with curled goat horns and hanging bone charms', { t: 'champion', cost: 1, bonus: 1, win: [{ kind: 'spellChoice', n: 2 }, { kind: 'skill', n: 1 }] }),
  S('Peaks', 'Campfire', 'Abandoned Campfire', 'A dead campfire and a bedroll. Someone left in a hurry.',
    'a small dead campfire with a rolled bedroll, a cooking pot and a backpack in the snow', {
      t: 'search', cost: 1, table: [
        { w: 3, text: 'You rekindle it and rest.', out: [{ kind: 'soul', n: 3 }] },
        { w: 2, text: 'A journal of frost workings.', out: [{ kind: 'spell', school: 'frost' }] },
        { w: 1, text: 'Whatever chased them off is still here. You flee, exhausted.', out: [{ kind: 'debuff', debuff: 'drained' }] },
      ],
    }),
  S('Peaks', 'AvalancheShelf', 'Avalanche Shelf', 'A snow shelf over a glittering crevasse. Reach for the glint?',
    'an overhanging shelf of snow and ice above a crevasse with something glittering inside', {
      t: 'search', cost: 1, table: [
        { w: 2, text: 'You pull an ancient tome from the ice.', out: [{ kind: 'spellChoice', n: 2 }] },
        { w: 3, text: 'The shelf gives way. You barely escape the avalanche.', out: [{ kind: 'loseSoul', n: 3 }] },
      ],
    }),
  S('Peaks', 'IceCave', 'Ice Cave', 'A cave mouth breathing freezing mist. Wealth or ruin inside.',
    'the dark mouth of a small ice cave with icicles and blue glowing mist', { t: 'gamble', odds: 0.45 }),

  // ───────────── The Vast ─────────────
  S('Vast', 'SunkenIdol', 'Sunken Idol', 'A barnacled idol in the shallows. It will trade a working of the deep for soul energy.',
    'a barnacle-covered stone idol of a sea god half sunk in shallow water', { t: 'shrine', cost: 2, offer: 3 }),
  S('Vast', 'Lighthouse', 'Dark Lighthouse', 'A dead lighthouse lamp. Light it with fire and the drowned will thank you.',
    'a small ruined stone lighthouse tower with an unlit lamp at the top', {
      t: 'trial', school: 'fire', cost: 1, win: [{ kind: 'skill', n: 1 }, { kind: 'soul', n: 3 }], forceChance: 0.35, fail: [{ kind: 'debuff', debuff: 'drained' }],
    }),
  S('Vast', 'SirenRock', 'Siren Rock', 'A siren sings from this rock. Only tide magic can drown out the song.',
    'a jagged black sea rock with a harp and seashells on top, surrounded by foam', {
      t: 'trial', school: 'tide', cost: 1, win: [{ kind: 'spellChoice', n: 3 }, { kind: 'skill', n: 1 }], forceChance: 0.3, fail: [{ kind: 'debuff', debuff: 'hexed' }, { kind: 'loseSoul', n: 1 }],
    }),
  S('Vast', 'KrakenPool', 'Kraken Pool', 'Tentacles stir the tide pool. Send in a champion or walk away.',
    'a dark tide pool with giant tentacles rising out of the water', { t: 'champion', cost: 1, bonus: 2, win: [{ kind: 'skill', n: 2 }, { kind: 'soul', n: 2 }] }),
  S('Vast', 'Shipwreck', 'Shipwreck', 'The ribs of a wrecked ship. The captain\'s chest is still aboard.',
    'the broken wooden hull of a small shipwreck on black sand with a treasure chest', {
      t: 'search', cost: 1, table: [
        { w: 3, text: 'A sealed scroll case in the captain\'s chest.', out: [{ kind: 'spell', school: 'tide' }] },
        { w: 2, text: 'Drowned coins, still warm with souls.', out: [{ kind: 'soul', n: 2 }] },
        { w: 2, text: 'The drowned crew don\'t like thieves.', out: [{ kind: 'loseCard' }] },
      ],
    }),
  S('Vast', 'GiantClam', 'Giant Clam', 'An enormous clam, slightly open. Feed it soul energy for a pearl?',
    'an enormous half-open clam shell with a glowing pearl inside', { t: 'gamble', odds: 0.5 }),
];

export const scenariosOf = (r: WorldRegion) => SCENARIOS.filter((s) => s.region === r);
export const getScenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;

export function describeReward(r: Reward): string {
  switch (r.kind) {
    case 'soul': return `+${r.n} soul energy`;
    case 'skill': return `+${r.n} empowerment${r.n > 1 ? 's' : ''}`;
    case 'spell': return r.school ? `a ${SCHOOLS[r.school].name} spell` : 'a spell';
    case 'spellChoice': return `choose 1 of ${r.n} spells`;
    case 'purge': return 'remove a card from your deck';
    case 'debuff': return DEBUFFS[r.debuff].name;
    case 'loseSoul': return `−${r.n} soul energy`;
    case 'loseCard': return 'lose a random card';
  }
}
