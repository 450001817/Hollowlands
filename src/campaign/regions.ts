// Wilderness regions explored during a run: creature pools, binding costs, themed creature decks and features.
import { CARDS, getCard, isConstructedLegal } from '../game/cards';
import WILD_DECKS from './wild-decks.json';
import { rating } from '../game/ratings';
import { type Rarity, power, rarityOf } from '../game/power';
import type { CardDef, Region } from '../game/types';
import type { Rng } from './rng';

export type WildRegion = Exclude<Region, 'Basics'>; // same names as the world's regions
export const WILD_REGIONS: WildRegion[] = ['Bloodflats', 'DarkForest', 'Peaks', 'Vast'];

export interface RegionInfo {
  id: WildRegion;
  name: string;
  blurb: string;
  tint: string;
}

export const REGION_INFO: Record<WildRegion, RegionInfo> = {
  Bloodflats: { id: 'Bloodflats', name: 'The Bloodflats', blurb: 'Red salt plains where the undead and the blood-drunk gather.', tint: '#7a2a22' },
  DarkForest: { id: 'DarkForest', name: 'The Dark Forest', blurb: 'A murk of fae, shadow beasts and things that wait in the trees.', tint: '#1f4a3a' },
  Peaks: { id: 'Peaks', name: 'The Frozen Peaks', blurb: 'Ice and thin air: goat-folk, wendigo and the ancient dragons.', tint: '#5a7a96' },
  Vast: { id: 'Vast', name: 'The Vast', blurb: 'A drowned coast of sirens, serpents and the hungry deep.', tint: '#1d3f6b' },
};

export const regionCreatures = (r: Region) => CARDS.filter((c) => c.region === r && c.type === 'creature');
export const regionSpells = (r: Region) => CARDS.filter((c) => c.region === r && c.type === 'spell');

/** The region's avatars of despair (Grief, Fear, Loneliness, Dread). Legendaries are a class of their own. */
export const isAvatar = (c: CardDef) => (c.power ?? 0) >= 8 && !c.legendary;
/** The region's Legendary husk (Azhog, Oubolith, Krusc, Levianeoth): met only on its summit. */
export const isLegendary = (c: CardDef) => !!c.legendary;

/**
 * Soul energy to bind a husk outright, without battling it. Follows the card's measured power (src/game/power.ts):
 * a typical husk costs 3-4, the strongest 8-10, and nothing more than 10. A little is added for sheer size.
 */
export function bindCost(c: CardDef, _deck: string[] = []): number {
  if (c.legendary) return MAX_BIND;
  if (c.id in BIND_OVERRIDE) return BIND_OVERRIDE[c.id];
  const z = (power(c.id) - 50) / POWER_SPREAD;
  return Math.max(1, Math.min(MAX_BIND, Math.round(3.2 + z * 1.6 + (c.power ?? 0) * 0.3)));
}
/** Binding costs set by hand after playtesting (the Hollowlands card list), over the formula. */
const BIND_OVERRIDE: Record<string, number> = { Loneliness: 5 };
/** One standard deviation of measured power, and the most any binding can cost. */
const POWER_SPREAD = 2.9;
export const MAX_BIND = 10;

/** Dragons and the demon avatars (Grief, Fear, Loneliness, Dread): only common on a region's summit (tier 3). */
export const isApex = (c: CardDef) => isAvatar(c) || /Dragon/.test(c.name);
/**
 * How often a husk turns up when an area is explored, by the area's tier (1 = outer ring, 3 = summit).
 * Weak husks crowd the outer ring; stronger ones grow common deeper in; dragons and demons rule the summit.
 */
const TIER_WEIGHTS: Record<1 | 2 | 3, Record<Rarity | 'apex', number>> = {
  1: { common: 6, uncommon: 3, rare: 0.8, apex: 0.1 },
  2: { common: 2.5, uncommon: 5, rare: 3, apex: 0.6 },
  3: { common: 0.8, uncommon: 2.5, rare: 5, apex: 6 },
};
/** How often a husk turns up, by its measured rarity and the area's tier; dragons and demons rule the summit. */
/** How often a region's Legendary turns up in a summit (tier 3) area, next to its natives; never lower down. */
export const LEGENDARY_WEIGHT = 1.5;
export function encounterWeight(c: CardDef, tier: 1 | 2 | 3 = 1): number {
  if (c.legendary) return tier === 3 ? LEGENDARY_WEIGHT : 0;
  const w = TIER_WEIGHTS[tier];
  return isApex(c) ? w.apex : w[rarityOf(c.id)];
}

/** Each earlier sighting this run multiplies a husk's chance of turning up again by this. */
export const REPEAT_FACTOR = 0.3;

/**
 * The husks in a newly explored area: weighted by `encounterWeight`, never the same one twice in an area,
 * and much less likely to be one already met this run (`seen`: sightings so far this run, by card id).
 */
/**
 * How common the Acropolis's own husks are out in the wilds, relative to a native husk of the same rarity. They
 * wander in from the island's centre, thinning out the deeper you go: about one husk in five on the outer ring, much
 * rarer in tier 2, and on the summit only the Acropolis's rare husks, and only now and then.
 */
export const ACROPOLIS_WANDER: Record<1 | 2 | 3, number> = { 1: 0.15, 2: 0.035, 3: 0.05 };
const acropolisShare = (c: CardDef, tier: 1 | 2 | 3) => (tier === 3 && rarityOf(c.id) !== 'rare' ? 0 : ACROPOLIS_WANDER[tier]);
export function rollCreatures(region: WildRegion, rng: Rng, seen: ReadonlyMap<string, number> = new Map(), tier: 1 | 2 | 3 = 1): string[] {
  const pool = [...regionCreatures(region), ...regionCreatures('Basics')];
  const share = (c: CardDef) => (c.region === 'Basics' ? acropolisShare(c, tier) : 1);
  const n = rng.weighted([1, 2, 3], [4, 4, 2]);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const left = pool.filter((c) => !out.includes(c.id));
    out.push(rng.weighted(left, left.map((c) => encounterWeight(c, tier) * share(c) * REPEAT_FACTOR ** (seen.get(c.id) ?? 0))).id);
  }
  return out;
}

const TRIBES = ['Goblin', 'Undead', 'Fae', 'Siren', 'Goat', 'Blud', 'Vampire', 'Murk', 'Shadow', 'Dragon', 'Hag'];
const tribeOf = (c: CardDef) => TRIBES.filter((t) => c.name.includes(t));

// ───────────── Creature decks ─────────────
/**
 * The plan a wild creature's 10-card deck is built around, read from the creature's own card:
 * - horde: its tribe, to stack into big Hordes, with spells that summon and push them forward;
 * - stealth: hidden creatures and the spells that reward ambushes;
 * - drown: sirens and drowning control from the deep;
 * - souls: creatures that die well (high Soul Value, Death and Bloodlust effects) feeding big, expensive spells,
 *   with sacrifice outlets to cash creatures in;
 * - defender: creatures that hold ground (Allure, defending bonuses), with spells that cancel or punish attacks;
 * - spellcaster: Fae and cost-cutters with a stack of cheap spells;
 * - rush: fast, strong attackers backed by combat spells that win battles and push through.
 */
export type Archetype = 'horde' | 'stealth' | 'drown' | 'souls' | 'defender' | 'spellcaster' | 'rush';

export function archetypeOf(c: CardDef): Archetype {
  const t = c.text;
  if (c.kw?.horde) return 'horde';
  if (c.kw?.stealth || /Ambush|Stealth/.test(t)) return 'stealth';
  if (/Fae/.test(c.name) || c.spellCostMod || c.onAllyCast || c.castFromPurgatory || /spell/i.test(t)) return 'spellcaster';
  if (/Drown/.test(t) || /Siren/.test(c.name)) return 'drown';
  if ((c.souls ?? 0) >= 3 || /Death:|Bloodlust|Purgatory|Lingering/.test(t) || c.revive) return 'souls';
  if (c.kw?.allure || /defending|cannot move|back ?row/i.test(t) || c.cantMove || c.cantCommand || c.backRowOnly) return 'defender'; // a wall that never moves (Island Tortoise) holds ground too
  return 'rush';
}

/** Spells each plan wants, best first (only ones that exist are used). */
export const PLAN_SPELLS: Record<Archetype, string[]> = {
  rush: ['Bloodsurge', 'Battle', 'Empower', 'Swiftness', 'Fevor', 'Stalk', 'Silence', 'LightningStrike', 'Enrage', 'SurgeSummon'],
  horde: ['Fevor', 'SurgeSummon', 'Empower', 'Battle', 'Swiftness', 'Bloodsurge', 'Resummon'],
  stealth: ['Stalk', 'Enshroud', 'SnowBlind', 'AcidPit', 'ChokingVines', 'Silence', 'Translocate'],
  drown: ['Noyade', 'TidalWave', 'Bloat', 'MorbidCuriosity', 'Whirlpool', 'Pitfall', 'Freeze'],
  souls: ['SoulHarvest', 'BludRitual', 'Meteor', 'Ablaze', 'FireBlast', 'BindinBlood', 'Noyade', 'Emergence', 'Renewal', 'SmiteTheMighty', 'Resummon'],
  defender: ['Rebuke', 'Pitfall', 'ArcticWind', 'AcidPit', 'Protection', 'Freeze', 'ChokingVines', 'LightningStrike'],
  spellcaster: ['LightningStrike', 'PrimortialRune', 'AstralAwakening', 'MindSeize', 'Ignite', 'Bloodboil', 'Swiftness', 'Freeze', 'FireBlast'],
};
/** How many of the 10 cards are spells, by plan. */
const PLAN_SPELL_COUNT: Record<Archetype, number> = { rush: 3, horde: 2, stealth: 3, drown: 4, souls: 4, defender: 3, spellcaster: 4 };

/** How well a creature card supports a plan (on top of its measured strength). */
export function fit(plan: Archetype, boss: CardDef, c: CardDef): number {
  const t = c.text, kw = c.kw ?? {};
  const sameTribe = tribeOf(c).some((x) => tribeOf(boss).includes(x));
  let f = sameTribe ? 4 : 0;
  switch (plan) {
    case 'rush': f += (kw.rush ? 6 : 0) + (kw.nimble ? 3 : 0) + Math.max(0, (c.power ?? 0) - 2) * 1.5 - (c.cantMove || c.cantCommand ? 10 : 0); break;
    case 'horde': f += kw.horde ? (sameTribe ? 8 : 3) : -4; break;
    case 'stealth': f += (kw.stealth ? 7 : 0) + (/Ambush/.test(t) ? 4 : 0); break;
    case 'drown': f += (/Drown/.test(t) ? 6 : 0) + (/Siren/.test(c.name) ? 5 : 0); break;
    case 'souls': f += (c.souls ?? 0) * 3.5 + (/Death:|Bloodlust/.test(t) ? 3 : 0) + (c.revive ? 3 : 0) - ((c.souls ?? 0) <= 1 && !/Death:/.test(t) ? 4 : 0); break;
    case 'defender': f += (kw.allure ? 6 : 0) + (/defending/.test(t) ? 5 : 0) + (c.cantCommand ? 3 : 0) + (c.souls ?? 0); break;
    case 'spellcaster': f += (/Fae/.test(c.name) ? 5 : 0) + (c.spellCostMod || c.onAllyCast || c.spellDiscount ? 6 : 0) + (/spell/i.test(t) ? 2 : 0); break;
  }
  return f;
}

/** Proven all-rounders a focused deck reaches for, whatever its plan (by measured power, src/game/power.ts). */
const STAPLE_SPELLS = ['Battle', 'Bloodsurge', 'Rebuke', 'ArcticWind', 'LightningStrike', 'SmiteTheMighty', 'Empower', 'Swiftness', 'PrimortialRune', 'BuriedinSnow', 'Freeze'];
export type Tier = 1 | 2 | 3;
/** A wild deck's size. */
export const WILD_DECK_SIZE = 10;

/** Copies of the husk itself in its own deck: two (three small Horde husks), one of an avatar or a Legendary. */
export function bossCopies(boss: CardDef) {
  return isAvatar(boss) || boss.legendary ? 1 : archetypeOf(boss) === 'horde' && (boss.power ?? 0) <= 2 ? 3 : 2;
}
/**
 * The cards a wild husk's deck may draw on: its own region's and the Acropolis's (`wide`: any region's, for the
 * summit's meta decks). Never another Legendary or avatar of despair, nor a spell no small deck could pay for.
 */
export function wildPool(boss: CardDef, wide = false): CardDef[] {
  return CARDS.filter((c) => isConstructedLegal(c) && c.id !== boss.id && !c.legendary && !(c.type === 'creature' && isAvatar(c))
    && !(c.type === 'spell' && (c.cost ?? 0) > 8) && (wide || c.region === boss.region || c.region === 'Basics'));
}
/** Does this card serve the husk's plan (its tribe, its keywords, or the plan's own spells)? */
export function onPlan(boss: CardDef, id: string): boolean {
  const c = getCard(id), plan = archetypeOf(boss);
  if (id === boss.id) return true;
  return c.type === 'spell' ? PLAN_SPELLS[plan].includes(id) : fit(plan, boss, c) >= 4;
}

/** What a tier may put in a husk's deck: tier 1 nothing rare and no spell over 3 Souls; tier 3 any region's cards. */
export function tierPool(boss: CardDef, tier: Tier): CardDef[] {
  return tier === 1 ? wildPool(boss).filter((c) => rarityOf(c.id) !== 'rare' && !(c.type === 'spell' && (c.cost ?? 0) > 3)) : wildPool(boss, tier === 3);
}
/** Most spells a tier 1 deck holds (the rest are husks). */
export const T1_MAX_SPELLS = 3;
/**
 * How many of a deck's cards (the husk's own copies included) must serve its plan: 6 at tier 1, 7 at tier 2, none at
 * tier 3; fewer where the husk's region and the Acropolis hold too few such cards (a lone defender, say).
 */
export function planFloor(boss: CardDef, tier: Tier): number {
  if (tier === 3) return 0;
  const on = tierPool(boss, tier).filter((c) => onPlan(boss, c.id));
  const copies = (c: CardDef) => Math.min(3, c.maxCopies ?? 3);
  const spells = on.filter((c) => c.type === 'spell').reduce((a, c) => a + copies(c), 0);
  const kin = on.filter((c) => c.type === 'creature').reduce((a, c) => a + copies(c), 0);
  const reachable = bossCopies(boss) + Math.min(tier === 1 ? T1_MAX_SPELLS : WILD_DECK_SIZE, spells) + kin;
  return Math.min(tier === 1 ? 6 : 7, reachable);
}

function deckBuilder(boss: CardDef) {
  const deck: string[] = [];
  const count = (id: string) => deck.filter((x) => x === id).length;
  const add = (id: string, max = 3) => { if (deck.length < WILD_DECK_SIZE && count(id) < Math.min(max, getCard(id).maxCopies ?? 3)) { deck.push(id); return true; } return false; };
  for (let k = 0; k < bossCopies(boss); k++) add(boss.id);
  return { deck, add };
}

/**
 * Tier 1, the outer ring: a thematic deck. The husk, its kin (same tribe first, then its region's husks that share its
 * plan) and a couple of the plan's cheap spells. No rare cards but the husk itself, so it plays fair, but every deck
 * still has a plan that wins: Hordes stack, Stealth husks ambush, souls feed spells.
 */
function thematicDeck(boss: CardDef, rng: Rng): string[] {
  const plan = archetypeOf(boss), pw = boss.power ?? 0;
  const { deck, add } = deckBuilder(boss);
  const pool = wildPool(boss).filter((c) => rarityOf(c.id) !== 'rare');
  const inPool = new Set(pool.map((c) => c.id));
  const nSpells = plan === 'souls' || plan === 'drown' || plan === 'spellcaster' ? 3 : 2;
  let spells = PLAN_SPELLS[plan].filter((id) => inPool.has(id) && (getCard(id).cost ?? 0) <= 3);
  if (spells.length < nSpells) spells = [...spells, ...pool.filter((c) => c.type === 'spell' && (c.cost ?? 0) <= 2 && !spells.includes(c.id)).map((c) => c.id)];
  for (const id of rng.shuffled(spells.slice(0, nSpells + 2)).slice(0, nSpells)) add(id, 1);
  const kin = pool.filter((c) => c.type === 'creature' && (c.power ?? 0) <= Math.max(pw + 1, 4))
    .map((c) => ({ c, score: fit(plan, boss, c) + (tribeOf(c).some((t) => tribeOf(boss).includes(t)) ? 3 : 0) + (c.region === boss.region ? 2 : 0) + (rating(c.id) - 50) * 0.2 + rng.next() * 3 }))
    .sort((x, y) => y.score - x.score);
  for (const { c } of kin) { if (deck.length >= WILD_DECK_SIZE) break; add(c.id, 2); add(c.id, 2); }
  return deck;
}

/**
 * Tier 2 (and the fallback for tier 3): a focused deck. The husk with the strongest proven cards of its region and the
 * Acropolis that serve its plan, and the best-measured spells for it. (The decks actually met are tuned by simulation
 * from this start: see wild-decks.json and src/bench/wild-optimize.test.ts.)
 */
export function focusedDeck(boss: CardDef, rng: Rng, wide = false): string[] {
  const plan = archetypeOf(boss), pw = boss.power ?? 0;
  const { deck, add } = deckBuilder(boss);
  const pool = wildPool(boss, wide);
  const inPool = new Set(pool.map((c) => c.id));
  const nSpells = PLAN_SPELL_COUNT[plan];
  // The plan's own spells, strongest first, and the best staple to round them out.
  const affordable = (id: string) => inPool.has(id) && (getCard(id).cost ?? 0) <= (plan === 'souls' ? 6 : 4);
  const planSpells = PLAN_SPELLS[plan].filter(affordable).sort((x, y) => power(y) - power(x));
  const staple = STAPLE_SPELLS.filter((id) => affordable(id) && !planSpells.includes(id)).sort((x, y) => power(y) - power(x))[0];
  const picked = [...planSpells.slice(0, Math.max(1, nSpells - 1)), ...(staple ? [staple] : [])];
  if (picked.length && nSpells >= 3) picked.splice(1, 0, picked[0]);
  for (const id of picked.slice(0, nSpells)) add(id, 2);
  // Kin that serve the plan come first (strongest proven ones), then the strongest of the rest.
  const kin = pool.filter((c) => c.type === 'creature' && (c.power ?? 0) <= Math.max(pw + 2, 6))
    .map((c) => ({ c, score: (onPlan(boss, c.id) ? 12 : 0) + fit(plan, boss, c) * 0.3 + (power(c.id) - 50) * 1.2 + (c.region === boss.region ? 1 : 0) + rng.next() }))
    .sort((x, y) => y.score - x.score);
  for (const { c } of kin) { if (deck.length >= WILD_DECK_SIZE) break; add(c.id, 2); add(c.id, 2); }
  return deck;
}

/** Decks tuned by simulation for tiers 2 and 3 (src/bench/wild-optimize.test.ts), by the husk's card id. */
const TUNED = WILD_DECKS as Record<string, { t1?: string[]; t2?: string[]; t3?: string[] }>;

/**
 * The deck a wild husk fights with, by the tier of the area it is met in:
 * - tier 1: thematic (its kin and plan, nothing rare), beatable but never trivial;
 * - tier 2: focused, its plan built from proven powerful cards and combos;
 * - tier 3: the husk set into a meta strategy, any region's cards, tuned to win.
 */
export function creatureDeck(cardId: string, rng: Rng, tier: Tier = 1): string[] {
  const boss = getCard(cardId);
  const tuned = TUNED[cardId]?.[`t${tier}`];
  if (tuned?.length) return [...tuned];
  return tier === 1 ? thematicDeck(boss, rng) : focusedDeck(boss, rng, tier === 3);
}

/** The plan behind a creature's deck, in a few words (shown to the player). */
export const PLAN_NAMES: Record<Archetype, string> = {
  rush: 'Rush — fast attackers and combat spells', horde: 'Horde — stacks its kin and pushes forward',
  stealth: 'Stealth — hidden husks and ambushes', drown: 'Drown — sirens and the deep',
  souls: 'Soul engine — husks that die into big spells', defender: 'Defender — holds ground and punishes attacks',
  spellcaster: 'Spellcaster — cheap spells and cost-cutters',
};

// ───────────── Physical size (for sprites in scenes) ─────────────
/** How big the creature is in the world, judged from its art: sprites are scaled by this, not by Power. */
export type BodySize = 'tiny' | 'small' | 'medium' | 'large' | 'huge';
export const BODY_SIZE: Record<string, BodySize> = {
  // The Acropolis (its husks wander every region)
  Basilisk: 'medium', CavernWarg: 'medium', Djinn: 'medium', Drake: 'large', FaeFairy: 'tiny', FaeMatron: 'small', FaePixie: 'tiny',
  FaeSprite: 'tiny', FaeUnicorn: 'medium', Gargoyle: 'medium', GoblinCultist: 'small', GoblinLord: 'medium', GoblinMage: 'small',
  GoblinWarrior: 'small', Homunculus: 'small', Ogre: 'large', SkeletonWarrior: 'medium', Thrull: 'medium', UndeadSeeker: 'medium',
  Vashnu: 'large', Wrath: 'huge', Zombie: 'medium',
  // The Bloodflats
  BludHerald: 'medium', BludReaper: 'medium', Bludwurm: 'huge', GoblinBludfiend: 'small', Grief: 'huge', HighBludLord: 'medium',
  Minotaur: 'large', Pheonix: 'medium', UndeadDragon: 'huge', UndeadGhoul: 'medium', UndeadGoliath: 'large', UndeadNecromancer: 'medium',
  VampireDeathlord: 'large', VampireSpawn: 'small',
  // The Dark Forest
  ArchFae: 'medium', CorruptedTreant: 'large', FaeSpriggan: 'small', Fear: 'large', ForestDrake: 'medium', GiantSpider: 'medium',
  GreenDragon: 'huge', HagoftheMurk: 'medium', MurkGoblin: 'small', MurkWarg: 'medium', ShadowBoar: 'medium', ShadowFae: 'small',
  ShadowGoblin: 'small', SoulLilly: 'small',
  // The Frozen Peaks
  CuriousSphynx: 'large', FamishedGoblin: 'small', FrozenFae: 'small', GoatBrute: 'large', GoatMan: 'medium', GoatRitualist: 'medium',
  Jackalope: 'tiny', Loneliness: 'huge', MigratoryPreditor: 'medium', PrimevalDragon: 'huge', Roc: 'large', SnowHag: 'medium',
  UndeadHorseman: 'large', Wendigo: 'large',
  // The Vast
  AlluringSiren: 'medium', CoralDragon: 'huge', DeathlessWhale: 'huge', Dread: 'huge', FamishedSirens: 'medium', GiantCrab: 'medium',
  GorgingFish: 'small', LightKeeper: 'medium', MistFae: 'small', RegalSiren: 'medium', SeaSerpent: 'huge', TheKraken: 'huge',
  Waterhorse: 'large', IslandTortoise: 'huge', MistGoblin: 'small',
  // The Legendaries (one per region, met only on its summit)
  AzhogUndeadArtery: 'huge', OubolithSoulReaper: 'large', KruscVoracious: 'huge', LevianeothSurgingTide: 'huge',
};
/** Sprite height in scene pixels (scenes are 458×256; the walkable ground is the bottom third). */
export const BODY_HEIGHT: Record<BodySize, number> = { tiny: 34, small: 50, medium: 70, large: 92, huge: 118 };
export const bodySize = (id: string): BodySize => BODY_SIZE[id] ?? 'medium';
