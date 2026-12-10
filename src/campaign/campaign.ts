// The full Hollowlands game: draft → runs into the wilds → duels in the Acropolis → champion.
// All state is plain JSON (CampaignState) so a game can be saved between phases.
import { CARDS, getCard } from '../game/cards';
import { BotAgent, runBotTurn } from '../game/bot';
import { Game } from '../game/engine';
import type { Region, CardDef, PlayerId } from '../game/types';
import { buildDeck, marginalValue } from '../game/deckcraft';
import { type Look, DEFAULT_LOOK, lookFor } from './profile';
import { currentAccount, readItem, writeItem } from '../storage';
import { Rng } from './rng';
import { type Added, addCards, dissolveExcess } from '../market/market';
import { RARITY_WEIGHT, rarityOf } from '../game/power';
import { BIND_DISCOUNT, OLD_SKILL_COSTS, SKILLS, WELL_BONUS, type SkillId, cannotLearn, conjureCost, getSkill } from './skills';
import { bindCost, creatureDeck, encounterWeight, isAvatar, regionCreatures, regionSpells, rollCreatures } from './regions';
import { DEBUFFS, type Debuff, type Reward, SCHOOLS, type School, getScenario, scenariosOf, schoolSpells } from './scenarios';
import { ENTRY_SCENE, type Exit, WORLD, WORLD_REGIONS, type WorldRegion, sceneId } from './world';
import { assignThemes, getTheme, preferFor, want } from './botplan';

export const START_SOUL = 10;
/** A card picked by measured rarity: commons three times as often as rares (src/game/power.ts). */
function rarePick(rng: Rng, ids: readonly string[]): string {
  return rng.weighted(ids, ids.map((id) => RARITY_WEIGHT[rarityOf(id)]));
}
/** `n` different cards picked by rarity. */
function rareSample(rng: Rng, ids: readonly string[], n: number): string[] {
  let left = [...ids];
  const out: string[] = [];
  while (out.length < n && left.length) {
    const id = rarePick(rng, left);
    out.push(id);
    left = left.filter((x) => x !== id);
  }
  return out;
}
/** Empowerment for winning a battle against a husk during a run. */
export const EMPOWER_PER_BATTLE = 1;
/** Empowerment for beating or binding a run's bounty husk. */
export const BOUNTY_EMPOWER = 2;
/** Soul energy to move sideways or down, to climb a tier, and the extra per tier above the outer ring. */
export const TRAVEL_SIDE = 1, TRAVEL_UP = 2, TRAVEL_PER_TIER = 1;
/** Empowerment for losing a champion match in the Acropolis. */
export const EMPOWER_PER_DUEL_LOSS = 5;
/** Rough worth of a scenario outcome, for Lucky's pick of the better of two. */
function rewardValue(r: Reward): number {
  switch (r.kind) {
    case 'soul': return r.n;
    case 'skill': return r.n * 3;
    case 'spell': return 3;
    case 'spellChoice': return 4;
    case 'purge': return 1;
    case 'debuff': return -4;
    case 'loseSoul': return -r.n;
    case 'loseCard': return -5;
  }
}
export const CHAMPION_POINTS = 3;
export const PACKS = 3;
export const PACK_SIZE = 8;
/** Cards each player drafts in total. */
export const DRAFT_TOTAL = PACK_SIZE * 3;
/** Decks are built to exactly this many cards from everything a player owns. */
export const DECK_SIZE = 20;
/** Challenging another player's shade: the least soul that can be wagered, and the step wagers pay out in. */
export const CHALLENGE_RATE = 2;
/** Empowerment for a won challenge: 2 soul earns 1, 4 earns 3, 6 earns 5, and so on (odd wagers round down). */
export function challengeGain(wager: number): number {
  const steps = Math.floor(wager / CHALLENGE_RATE);
  return steps < 1 ? 0 : 2 * steps - 1;
}
/** Bots conjure a copy of a card they own for this much empowerment (people pay conjureCost), up to this many copies. */
export const BOT_CONJURE = 1, BOT_CONJURE_MAX = 3;
/** Skills that only help a person (seeing a husk's deck, editing a deck out in the wilds): bots never learn them. */
const BOT_SKIPS: SkillId[] = ['huskSight', 'fieldDeck'];
/** Chance that a pack's rare slot actually holds a rare. */
export const RARE_CHANCE = 0.25;
export const SPELL_SLOTS = 2;
export const RARES = ['Basilisk', 'Djinn', 'GoblinLord', 'FaeMatron', 'Wrath'];
const BASIC_SPELLS = CARDS.filter((c) => c.region === 'Basics' && c.type === 'spell').map((c) => c.id);
const BASIC_COMMONS = CARDS.filter((c) => c.region === 'Basics' && c.type === 'creature' && !RARES.includes(c.id)).map((c) => c.id);

/**
 * A creature met in the wilds. `fought`: it has been battled (each creature can be battled only once); `beaten`: you
 * won (and so bound it). Its battle deck is fixed by its key (see Campaign.wildDeck), so Husk Sight shows the real one.
 */
export interface Encounter { key: number; cardId: string; cost: number; fought: boolean; beaten: boolean; bound: boolean }
export interface ScenarioSlot { id: string; done: boolean; result?: string }
export interface SceneState { creatures: Encounter[]; scenarios: ScenarioSlot[] }
/** A choice the player still has to make before carrying on. */
export type Pending = { kind: 'purge' } | { kind: 'spellChoice'; options: string[] };
export interface RunState {
  start: WorldRegion; scene: string; scenes: Record<string, SceneState>; trail: string[];
  log: string[]; done: boolean; bound: string[]; gained: string[]; removed: string[]; lost: string[];
  pending: Pending[]; debuffs: Debuff[];
  /** War Binding: the one free lost challenge wager this run has been used. */
  warUsed?: boolean;
  /** This run's bounty: a husk of the region worth extra empowerment when beaten or bound; and whether it's been claimed. */
  bounty?: string;
  bountyClaimed?: boolean;
  /** Players (by seat) whose shade this player has challenged this run: each can be challenged once a run. */
  challenged?: number[];
}
export interface CPlayer {
  seat: number; name: string; human: boolean;
  /** Every card the player owns (drafted, bound, found). */
  deck: string[];
  /** The 20 cards they actually play with, chosen from `deck`. */
  build: string[];
  champ: number; faced: number[]; byes: number;
  soul: number; skill: number; drainedNext: boolean; run: RunState | null;
  /** Skills learned with skill points this game. */
  skills?: SkillId[];
  /** Skills were learned under the rebalanced tree (older saves are refunded once). */
  skillsV2?: boolean;
  /** How this player's Soul Mage looks (cosmetic). */
  look?: Look;
  /** A bot's theme: the region and plan it builds towards (see botplan.ts). */
  theme?: string;
  /** Multiplayer: the deck is built and this player is ready for the first run. */
  ready?: boolean;
  /** Multiplayer: this player's soul is back at the Acropolis for the round (others may still be out). */
  recalled?: boolean;
  /** Prize packs this player has left to open, and what they opened (humans only). */
  prizes?: { left: number; opened: OpenedPack[] };
  /** Done opening prize packs. */
  prizesDone?: boolean;
}
export interface Duel { a: number; b: number | null; winner: number | null | 'draw'; human: boolean }
/** `chosen`: each human's pick from their current pack, once made (packs pass when every human has picked). */
export interface DraftState { round: number; packs: string[][]; picks: string[][]; chosen?: (number | null)[] }
/**
 * 'prep': deck building before a champion match (the round's duels, or a standoff round). Players who come home early
 * build while the others are still out; it closes when everyone is ready (online: 5 minutes after the last returns).
 * 'others' is from older saves (the bots' runs used to have a phase of their own).
 */
export type Phase = 'draft' | 'build' | 'region' | 'explore' | 'others' | 'prep' | 'duels' | 'finals' | 'reward' | 'over';

export interface CampaignState {
  seed: number; rng: number; phase: Phase; round: number; players: CPlayer[];
  draft: DraftState | null; duels: Duel[]; finalists: number[]; bracket: Duel[]; champion: number | null;
  /** What the deck-building phase leads to, and the round whose bots have finished their runs. */
  prepFor?: 'duels' | 'finals';
  botsDone?: number;
  reward: string | null; log: string[]; nextKey: number;
  /** Prize packs the human has left to open, and what they opened. */
  prizes?: { left: number; opened: OpenedPack[] };
}

// ───────────── Prize packs ─────────────
/** The five card sets a prize pack can come from. */
export type PackSet = 'Basics' | 'Bloodflats' | 'DarkForest' | 'Peaks' | 'Vast';
export const PACK_SETS: PackSet[] = ['Basics', 'Bloodflats', 'DarkForest', 'Peaks', 'Vast'];
export const PACK_SET_NAMES: Record<PackSet, string> = { Basics: 'The Acropolis', Bloodflats: 'The Bloodflats', DarkForest: 'The Dark Forest', Peaks: 'The Frozen Peaks', Vast: 'The Vast' };
/** `fresh`: which of the cards weren't in the permanent collection before this pack (shown as "New!"). */
export interface OpenedPack { set: PackSet; cards: string[]; rares: number[]; fresh?: number[];
  /** Which cards were beyond a full playset and dissolved into Pure Soul, and how much they gave. */
  dissolved?: number[]; pureSoul?: number }
/** Packs the Champion picks; everyone else gets one per champion point. */
export const CHAMPION_PACKS = 3;
/** Chance each slot of a prize pack holds a rare. */
export const PRIZE_RARE_CHANCE = 0.025;
/** Chance each slot of a prize pack holds a spell: the first is always a husk, the second is a spell half the time, the third a quarter. */
export const PRIZE_SPELL_CHANCE = [0, 0.5, 0.25];
/** A set's rares: the Acropolis's five; in each region, its avatar of despair and its dragon(s). */
export const setRares = (set: PackSet) => (set === 'Basics' ? RARES
  : CARDS.filter((c) => c.region === set && c.type === 'creature' && !c.legendary && ((c.power ?? 0) >= 8 || /Dragon/.test(c.name))).map((c) => c.id));
/** Is this one of the cards packs call "Rare!" (the Acropolis's five, each region's avatar of despair and dragons)? */
export const isRareCard = (id: string) => setRares(getCard(id).region as PackSet).includes(id);
/**
 * Open a prize pack: 3 cards. The first is a creature; the second and third are each a spell half the time, otherwise
 * a creature. Every slot has a 2.5% chance to hold one of the set's rares instead.
 */
export function openPrizePack(set: PackSet, rng: Rng): OpenedPack {
  const rares = setRares(set);
  // Legendaries never come in packs: they are only met (and won) on a region's summit.
  const creatures = CARDS.filter((c) => c.region === set && c.type === 'creature' && !c.legendary && !rares.includes(c.id)).map((c) => c.id);
  const spells = CARDS.filter((c) => c.region === set && c.type === 'spell').map((c) => c.id);
  const cards: string[] = [];
  const hit: number[] = [];
  for (let slot = 0; slot < 3; slot++) {
    if (rares.length && rng.chance(PRIZE_RARE_CHANCE)) { cards.push(rng.pick(rares)); hit.push(slot); continue; }
    cards.push(rng.chance(PRIZE_SPELL_CHANCE[slot] ?? 0) ? rarePick(rng, spells) : rarePick(rng, creatures));
  }
  return { set, cards, rares: hit };
}

/** What engaging a scenario did, for the UI to show. */
export interface ScenarioResult { text: string; won?: boolean; revealed?: string; lines: string[] }
export interface EngageOpts { spell?: string; force?: boolean; creature?: string; stake?: number }

// Bot names are made up fresh for every game from these pieces (in the spirit of Ossia, Varn, Mirelle, Corvin, Ysolde).
const NAME_START = ['Os', 'Var', 'Mir', 'Thes', 'Cor', 'Ys', 'Has', 'Bran', 'Li', 'Se', 'Al', 'Eld', 'Kae', 'Mor', 'Ner', 'Sil', 'Tal', 'Ul', 'Vey', 'Wren', 'Gar', 'Fen', 'Ith', 'Dra', 'Ro', 'Hal', 'Ser', 'Bel', 'Cael', 'Od'];
const NAME_MID = ['', '', '', 'a', 'e', 'i', 'o', 'el', 'an', 'or'];
const NAME_END = ['sia', 'n', 'elle', 'saly', 'vin', 'olde', 'k', 'noch', 'o', 'fa', 'ric', 'wyn', 'ra', 'eth', 'mund', 'iel', 'as', 'ora', 'ith', 'dor', 'ane', 'ys', 'ka', 'mir'];
/** `count` bot names, all different, none of them one of `taken` (the humans' names). */
export function botNames(rng: Rng, count: number, taken: readonly string[] = []): string[] {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const out: string[] = [];
  for (let tries = 0; out.length < count; tries++) {
    let name = rng.pick(NAME_START) + rng.pick(NAME_MID) + rng.pick(NAME_END);
    name = name.replace(/([aeiouy])\1/g, '$1'); // no doubled vowels ("Liio")
    // Nothing hard to say: no vowels clashing ("Belaolde", "Kaeaneth"), no orcs, nothing too long.
    if (name.length < 3 || name.length > 8 || /[aeiouy]{2}[^aeiouy]*[aeiouy]{2}|[aeiou][aeiou]{2}|[aeo][ao]|ork/i.test(name.slice(1))) continue;
    if (tries > 5000) name += ` ${out.length + 1}`; // can't happen at table sizes, but never loop forever
    if (used.has(name.toLowerCase())) continue;
    used.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

export function draftValue(c: CardDef): number {
  if (c.type === 'spell') return 2.6 + Math.min(2, (c.cost ?? 0) * 0.3);
  return (c.power ?? 0) + (c.souls ?? 0) * 0.6 + Object.keys(c.kw ?? {}).length * 0.8 + (RARES.includes(c.id) ? 2 : 0);
}
const cardWorth = (id: string) => draftValue(getCard(id));

export class Campaign {
  s: CampaignState;
  rng: Rng;
  private listeners = new Set<() => void>();
  /** Each bot's last built deck and what it was built from. */
  private botBuilds = new Map<number, { key: string; build: string[] }>();
  /** Guards against starting the same async work twice (React StrictMode runs effects twice in dev). */
  private busy = new Set<string>();
  /** The seat this copy of the game is shown for (always 0 in a solo game; each player's own seat online). */
  me = 0;
  /** Online: the clock running on this player now (an action, or deck building), as a local time it runs out. */
  timer: { label: string; until: number } | null = null;
  /**
   * A prize pack was opened for this seat. By default its cards join this browser's collection (solo play); the online
   * server replaces this with its own record, so the browser never decides what anyone earned.
   */
  onPrize: (seat: number, pack: OpenedPack) => void = (_seat, pack) => {
    const r = addToCollection(pack.cards);
    Object.assign(pack, { fresh: r.fresh, dissolved: r.dissolved, pureSoul: r.gained });
  };
  /** The game is over for this seat (solo play: record it in this browser's career). */
  onFinished: (seat: number) => void = (seat) => { recordCareer(this.s.champion === seat, this.player(seat).champ); };

  constructor(s: CampaignState) {
    this.s = s;
    this.rng = new Rng(s.rng);
    // Games saved before prize packs were per player.
    if (s.prizes && s.players[0] && !s.players[0].prizes) s.players[0].prizes = s.prizes;
    // Games saved under the old skill tree: refund what was spent and clear it, so it can be re-learned.
    for (const p of s.players) {
      if (p.skillsV2) continue;
      for (const id of p.skills ?? []) p.skill += OLD_SKILL_COSTS[id] ?? 0;
      p.skills = [];
      p.skillsV2 = true;
    }
  }

  /** `humans`: the real players (online), who take the first seats; the rest are bots. A solo game has one human. */
  static create(opts: { players: number; name?: string; seed?: number; look?: Look; humans?: { name: string; look: Look }[] }): Campaign {
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    const rng = new Rng(seed);
    const humans = opts.humans ?? [{ name: opts.name ?? 'You', look: opts.look ?? DEFAULT_LOOK }];
    // Fresh names every game, from their own stream so the rest of the game still plays out the same from its seed.
    const bots = botNames(new Rng(seed ^ 0x5bd1e995), Math.max(0, opts.players - humans.length), humans.map((h) => h.name));
    const players: CPlayer[] = Array.from({ length: Math.max(opts.players, humans.length) }, (_, i) => ({
      seat: i, name: i < humans.length ? humans[i].name : bots[i - humans.length], human: i < humans.length,
      deck: [], build: [], champ: 0, faced: [], byes: 0,
      soul: 0, skill: 0, drainedNext: false, run: null, skills: [], skillsV2: true,
      look: i < humans.length ? humans[i].look : lookFor(seed + i),
    }));
    const s: CampaignState = {
      seed, rng: rng.state, phase: 'draft', round: 0, players, draft: null, duels: [], finalists: [], bracket: [],
      champion: null, reward: null, log: [], nextKey: 1,
    };
    const c = new Campaign(s);
    c.rng = rng;
    c.startDraft();
    return c;
  }

  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  emit() { this.s.rng = this.rng.state; for (const f of this.listeners) f(); }
  log(t: string) { this.s.log.push(t); }
  /** The player this copy of the game is shown for. */
  get human() { return this.s.players[this.me]; }
  get humans() { return this.s.players.filter((p) => p.human); }
  player(seat: number) { return this.s.players[seat]; }

  // ───────────── Draft ─────────────
  /**
   * A pack of PACK_SIZE random Acropolis cards: a rare slot (a rare 25% of the time, otherwise another creature),
   * SPELL_SLOTS spell slots, and creature slots for the rest. Every slot is an independent draw, so a pack can hold duplicates.
   */
  makePack(): string[] {
    const rareSlot = this.rng.chance(RARE_CHANCE) ? this.rng.pick(RARES) : rarePick(this.rng, BASIC_COMMONS);
    const spells = Array.from({ length: SPELL_SLOTS }, () => rarePick(this.rng, BASIC_SPELLS));
    const creatures = Array.from({ length: PACK_SIZE - 1 - SPELL_SLOTS }, () => rarePick(this.rng, BASIC_COMMONS));
    return this.rng.shuffled([rareSlot, ...spells, ...creatures]);
  }
  startDraft() {
    this.s.draft = { round: 0, packs: this.s.players.map(() => this.makePack()), picks: this.s.players.map(() => []), chosen: this.s.players.map(() => null) };
    this.log(`The draft begins: 3 packs of ${PACK_SIZE} from the Acropolis.`);
    // Each bot settles on its theme now, so it drafts the Acropolis cards that theme's deck wants. (From a stream of
    // its own, so the rest of the game still plays out the same from its seed.)
    const bots = this.s.players.filter((p) => !p.human);
    for (const [seat, theme] of assignThemes(bots.map((p) => ({ seat: p.seat, owned: [] })), new Rng(this.s.seed ^ 0x2545f491))) this.player(seat).theme = theme;
  }
  /** A bot's pick: the card that most improves what it has drafted so far (strength + synergy), with a little noise. */
  botPick(pack: string[], picks: string[] = [], p?: CPlayer): number {
    // A bot with a theme wants the copies its target deck holds (beyond those, a card is judged on its own).
    const theme = getTheme(p?.theme);
    const themed = (id: string) => (theme && picks.filter((x) => x === id).length < (theme.copies.get(id) ?? 0) ? 4 : 0);
    let best = 0, bv = -Infinity;
    pack.forEach((id, i) => { const v = marginalValue(id, picks, DRAFT_TOTAL) + themed(id) + this.rng.next() * 0.8; if (v > bv) { bv = v; best = i; } });
    return best;
  }
  /**
   * A human picks card `idx` from their current pack. Once every human has picked, the bots pick too and the packs pass
   * (solo play: at once).
   */
  draftPick(idx: number, seat = this.me) {
    const d = this.s.draft;
    if (this.s.phase !== 'draft' || !d || !this.player(seat)?.human) return;
    if (!Number.isInteger(idx) || idx < 0 || idx >= d.packs[seat].length) return;
    d.chosen ??= this.s.players.map(() => null);
    d.chosen[seat] = idx;
    if (this.humans.some((p) => d.chosen![p.seat] === null)) { this.emit(); return; }
    d.packs.forEach((pack, k) => {
      const at = this.player(k).human ? d.chosen![k]! : this.botPick(pack, d.picks[k], this.player(k));
      d.picks[k].push(pack.splice(at, 1)[0]);
    });
    d.chosen = this.s.players.map(() => null);
    // Pass left on packs 1 and 3, right on pack 2.
    const n = d.packs.length;
    const dir = d.round % 2 === 0 ? 1 : -1;
    d.packs = d.packs.map((_, seat) => d.packs[(seat - dir + n) % n]);
    if (!d.packs[0].length) {
      d.round++;
      if (d.round < PACKS) d.packs = this.s.players.map(() => this.makePack());
      else {
        this.s.players.forEach((p, seat) => { p.deck = d.picks[seat]; if (!p.human) p.build = autoBuild(p.deck); });
        this.s.draft = null;
        this.log(`The draft is done. Each soul carries ${DRAFT_TOTAL} cards and builds a ${DECK_SIZE}-card deck from them.`);
        this.s.phase = 'build';
      }
    }
    this.emit();
  }

  // ───────────── Deck building ─────────────
  /** Replace a player's deck with `cards`, if they own every copy. */
  setBuild(seat: number, cards: string[]): boolean {
    const p = this.player(seat);
    const owned = countOf(p.deck);
    const want = countOf(cards);
    if (cards.length > DECK_SIZE || [...want].some(([id, n]) => (owned.get(id) ?? 0) < n)) return false;
    p.build = [...cards];
    this.emit();
    return true;
  }
  /**
   * A full deck: 20 cards, or every card they own if a lost wager has left them with fewer than 20.
   * (Champion duels need it; wild battles only need `canFight`.)
   */
  deckReady(seat: number) { const p = this.player(seat); return p.build.length > 0 && p.build.length === Math.min(DECK_SIZE, p.deck.length); }
  /** Wild husks can be fought with any deck that isn't empty: a card lost mid-run never locks a player out. */
  canFight(seat: number) { return this.player(seat).build.length > 0; }
  /** The deck a player fights with. Bots rebuild theirs automatically from what they own. */
  deckFor(seat: number): string[] {
    const p = this.player(seat);
    // A bot plays every card of its theme's target deck it owns (that deck is proven by simulation) and builds the
    // rest of its deck around them.
    const theme = getTheme(p.theme);
    // (Building takes a moment, so a bot's deck is only rebuilt when what it owns has changed.)
    if (!p.human) {
      const key = `${p.theme}|${[...p.deck].sort().join()}`;
      const hit = this.botBuilds.get(p.seat);
      if (hit?.key !== key) this.botBuilds.set(p.seat, { key, build: buildDeck(p.deck, DECK_SIZE, preferFor(theme), theme?.deck ?? []) });
      p.build = [...this.botBuilds.get(p.seat)!.build];
    }
    return p.build;
  }
  /** After a card leaves the collection, drop any copies the deck can no longer hold. */
  syncBuild(p: CPlayer) {
    const owned = countOf(p.deck);
    const keep: string[] = [];
    const used = new Map<string, number>();
    for (const id of p.build) {
      const n = used.get(id) ?? 0;
      if (n < (owned.get(id) ?? 0)) { keep.push(id); used.set(id, n + 1); }
    }
    p.build = keep;
  }
/**
   * Can this player build their deck right now? After the draft, before each champion match, and once home from a run;
   * with Field Deck, also while out exploring.
   */
  canBuild(seat = this.me) {
    const ph = this.s.phase, p = this.player(seat);
    return ph === 'build' || ph === 'prep' || ((ph === 'explore' || ph === 'region' || ph === 'others') && (!!p.recalled || this.knows(p, 'fieldDeck')));
  }
  /**
   * A player's deck is built and they're ready. After the draft: once every human is ready, the first run starts.
   * Before a champion match: once every human is ready (and the bots are back), the match begins.
   */
  finishBuild(seat = this.me) {
    if (!this.canBuild(seat) || !this.deckReady(seat)) return;
    this.player(seat).ready = true;
    if (this.s.phase === 'build') { if (this.humans.every((p) => p.ready)) this.startRound(); }
    else this.maybeEndPrep();
    this.emit();
  }
  /**
   * May this player watch other players' matches? Once their deck is built for the coming champion match (home and
   * ready while others are still out), or once their own champion duel is over (or they have a bye).
   */
  canSpectate(seat = this.me) {
    const ph = this.s.phase, p = this.player(seat);
    if (ph === 'duels' || ph === 'finals') return !this.humanDuel(ph === 'finals' ? this.s.bracket : this.s.duels, seat);
    return !!p.ready && (ph === 'prep' || ((ph === 'explore' || ph === 'region' || ph === 'others') && !!p.recalled));
  }
  /** Deck building before a champion match: everyone must be ready (a time limit online fills in the rest). */
  startPrep(kind: 'duels' | 'finals') {
    this.s.phase = 'prep';
    this.s.prepFor = kind;
    // Before a standoff round, everyone builds again; before the round's duels, those already home may be ready.
    if (kind === 'finals') for (const p of this.humans) p.ready = false;
    this.maybeEndPrep();
  }
  maybeEndPrep() {
    if (this.s.phase !== 'prep' || !this.humans.every((p) => p.ready)) return;
    if (this.s.prepFor === 'finals') { this.s.phase = 'finals'; return; }
    if (this.s.botsDone === this.s.round) this.startDuels();
  }
  /** Time's up (online): anyone not ready plays the deck they have, filled in automatically if it isn't complete. */
  forceReady() {
    for (const p of this.humans) {
      if (p.ready) continue;
      if (!this.deckReady(p.seat)) p.build = autoBuild(p.deck);
      p.ready = true;
    }
    if (this.s.phase === 'build') this.startRound(); else this.maybeEndPrep();
    this.emit();
  }

  // ───────────── Runs ─────────────
  startRound() {
    this.s.round++;
    this.s.duels = [];
    // Bots settle on what they build towards once they know what they drafted.
    const unthemed = this.s.players.filter((p) => !p.human && !getTheme(p.theme));
    if (unthemed.length) {
      const taken = this.s.players.map((p) => p.theme).filter((t): t is string => !!getTheme(t));
      for (const [seat, theme] of assignThemes(unthemed.map((p) => ({ seat: p.seat, owned: p.deck })), this.rng, taken)) this.player(seat).theme = theme;
    }
    for (const p of this.s.players) {
      if (!p.human) { this.botConjure(p); this.botLearn(p); }
      p.soul = START_SOUL - (p.drainedNext ? 2 : 0) + this.wellBonus(p);
      p.drainedNext = false;
      p.run = null;
      p.recalled = false;
      p.ready = false;
    }
    this.s.phase = 'region';
    this.log(`— Round ${this.s.round}: the souls go out into the wilds —`);
  }

  chooseRegion(seat: number, region: WorldRegion) {
    const p = this.player(seat);
    const start = sceneId(region, ENTRY_SCENE);
    p.run = { start: region, scene: start, scenes: {}, trail: [start], log: [], done: false, bound: [], gained: [], removed: [], lost: [], pending: [], debuffs: [] };
    // A bounty on one of the region's husks (not its dragons or demon: those are trophies of their own).
    const prey = regionCreatures(region).filter((c) => !isAvatar(c) && !c.legendary && !/Dragon/.test(c.name));
    p.run.bounty = this.rng.pick(prey).id;
    this.visit(p);
    p.run.log.push(`Your soul arrives in ${regionName(region)}. A bounty is posted on ${getCard(p.run.bounty!).name}.`);
    if (p.soul < START_SOUL + this.wellBonus(p)) p.run.log.push(`You are Drained: you start with ${p.soul} soul energy.`);
    if (p.human) { this.s.phase = 'explore'; void this.walkBots(); }
    this.emit();
  }

  /** Roll a scene's creatures and scenarios the first time it's visited this run. */
  visit(p: CPlayer) {
    const run = p.run!;
    if (run.scenes[run.scene]) return;
    const sc = WORLD[run.scene];
    // What this run has already shown, so later areas favour husks and interactables not yet met.
    const seenHusks = new Map<string, number>(), seenScenarios = new Map<string, number>();
    for (const s of Object.values(run.scenes)) {
      for (const e of s.creatures) seenHusks.set(e.cardId, (seenHusks.get(e.cardId) ?? 0) + 1);
      for (const x of s.scenarios) seenScenarios.set(x.id, (seenScenarios.get(x.id) ?? 0) + 1);
    }
    // Husks come from the scene's own region. A border scene (its art blends into a neighbour) draws each of its
    // husks from either region, so a group can be mixed; nowhere else does a husk stray from home.
    const border = [sc.borderLeft, sc.borderRight].filter((r): r is WorldRegion => !!r);
    let ids = rollCreatures(sc.region, this.rng, seenHusks, sc.tier);
    if (border.length) {
      const visitors = rollCreatures(this.rng.pick(border), this.rng, seenHusks, sc.tier);
      ids = ids.map((id, k) => (k < visitors.length && this.rng.chance(0.4) ? visitors[k] : id));
    }
    const creatures = ids.map((id) => this.encounter(id));
    const n = this.rng.weighted([0, 1, 2], [2, 5, 3]);
    // Unseen interactables first (shuffled), then the least-seen ones.
    const scenarios = this.rng.shuffled(scenariosOf(sc.region))
      .sort((a, b) => (seenScenarios.get(a.id) ?? 0) - (seenScenarios.get(b.id) ?? 0))
      .slice(0, n).map((d) => ({ id: d.id, done: false }));
    run.scenes[run.scene] = { creatures, scenarios };
  }
  encounter(cardId: string): Encounter { return { key: this.s.nextKey++, cardId, cost: bindCost(getCard(cardId)), fought: false, beaten: false, bound: false }; }
  here(p: CPlayer) { return p.run!.scenes[p.run!.scene]; }
  scene(p: CPlayer) { return WORLD[p.run!.scene]; }

  has(p: CPlayer, d: Debuff) { return !!p.run?.debuffs.includes(d); }
  /** The highest tier learned in a three-tier line (0 = none). */
  private tier(p: CPlayer, line: 'well' | 'bind') { return this.knows(p, `${line}3` as SkillId) ? 3 : this.knows(p, `${line}2` as SkillId) ? 2 : this.knows(p, `${line}1` as SkillId) ? 1 : 0; }
  /** Extra soul energy each run from the Wellspring line. */
  wellBonus(p: CPlayer) { return WELL_BONUS[this.tier(p, 'well')]; }
  /** Lucky: a chance roll is made twice and the better result kept. */
  private lucky(p: CPlayer, prob: number) { return this.rng.chance(prob) || (this.knows(p, 'lucky') && this.rng.chance(prob)); }
  /** A weighted pick; with Lucky, two picks and the better one (by `score`) kept. */
  private luckyPick<T>(p: CPlayer, items: readonly T[], weights: readonly number[], score: (x: T) => number): T {
    const a = this.rng.weighted(items, weights);
    if (!this.knows(p, 'lucky')) return a;
    const b = this.rng.weighted(items, weights);
    return score(b) > score(a) ? b : a;
  }
  knows(p: CPlayer, id: SkillId) { return !!p.skills?.includes(id); }

  // ───────────── Skill tree ─────────────
  learn(seat: number, id: SkillId): boolean {
    const p = this.player(seat);
    p.skills ??= [];
    if (cannotLearn(id, p.skills, p.skill)) return false;
    p.skill -= getSkill(id).cost;
    p.skills.push(id);
    this.log(`${p.name} learn${p.human ? '' : 's'} ${getSkill(id).name}.`);
    this.emit();
    return true;
  }
  /**
   * Bots conjure their theme's cards up to the copies its deck wants (BOT_CONJURE each, the most central first), then
   * spend what's left on skills.
   */
  private botConjure(p: CPlayer) {
    const theme = getTheme(p.theme);
    if (!theme) return;
    for (let guard = 0; guard < 40 && p.skill >= BOT_CONJURE; guard++) {
      const owned = countOf(p.deck);
      const options = [...owned].filter(([id, n]) => n < Math.min(BOT_CONJURE_MAX, theme.copies.get(id) ?? 0, getCard(id).maxCopies ?? 3))
        .sort((a, b) => (theme.core.get(b[0]) ?? 0) - (theme.core.get(a[0]) ?? 0));
      if (!options.length || !this.conjure(p.seat, options[0][0])) break;
    }
  }
  /** Bots spend their points on the cheapest skill they can learn, branch by branch (never ones only a person uses). */
  private botLearn(p: CPlayer) {
    p.skills ??= [];
    for (let guard = 0; guard < 9; guard++) {
      const next = SKILLS.filter((k) => !BOT_SKIPS.includes(k.id) && !cannotLearn(k.id, p.skills!, p.skill)).sort((a, b) => a.cost - b.cost)[0];
      if (!next) break;
      p.skill -= next.cost;
      p.skills.push(next.id);
    }
  }
  /**
   * Soul energy to take an exit from the current area: 1 sideways or down, 2 to climb up a tier,
   * +1 for every tier above the outer ring; Weary adds 1. Traveler makes going back to an area already visited this run
   * free, and a new area 1 cheaper (but never below 1).
   */
  travelCost(p: CPlayer, exit: Exit = 'left') {
    const cost = (exit === 'up' ? TRAVEL_UP : TRAVEL_SIDE) + (this.scene(p).tier - 1) * TRAVEL_PER_TIER + (this.has(p, 'weary') ? 1 : 0);
    if (!this.knows(p, 'traveler')) return cost;
    const to = this.scene(p).exits[exit];
    return to && p.run?.scenes[to] ? 0 : Math.max(1, cost - 1);
  }
  /** The cost to bind this creature right now (after a won battle and debuffs). */
  costNow(seat: number, e: Encounter): number {
    const p = this.player(seat);
    const discount = BIND_DISCOUNT[this.tier(p, 'bind')];
    const cost = e.cost + (this.has(p, 'hexed') ? 1 : 0);
    return cost <= 0 ? 0 : Math.max(1, cost - discount);
  }
  spend(p: CPlayer, n: number) { p.soul = Math.max(0, p.soul - n); }

  travel(seat: number, exit: Exit): boolean {
    const p = this.player(seat), run = p.run!;
    const to = this.scene(p).exits[exit];
    const cost = this.travelCost(p, exit);
    if (!to || run.done || p.soul < cost || run.pending.length) return false;
    this.spend(p, cost);
    const fresh = !run.scenes[to];
    run.scene = to;
    run.trail.push(to);
    this.visit(p);
    const sc = WORLD[to];
    run.log.push(`${fresh ? 'You follow the path' : 'You return'} to ${sc.subject} in ${regionName(sc.region)}. (−${cost} soul)`);
    this.afterSpend(p);
    if (p.human) void this.walkBots();
    return true;
  }

  bind(seat: number, key: number): boolean {
    const p = this.player(seat), run = p.run!;
    const e = this.here(p).creatures.find((x) => x.key === key);
    if (!e || e.bound || run.done) return false;
    const cost = this.costNow(seat, e);
    if (cost > p.soul) return false;
    this.spend(p, cost);
    e.bound = true;
    p.deck.push(e.cardId);
    run.bound.push(e.cardId);
    this.claimBounty(p, e.cardId);
    run.log.push(`You bind ${getCard(e.cardId).name} to your deck. (−${cost} soul)`);
    this.afterSpend(p);
    return true;
  }

  /**
   * The deck a wild husk fights with: fixed for each encounter (seeded by its key), so the deck Husk Sight shows is
   * the deck it plays. The area's tier sets how strong it is.
   */
  wildDeck(seat: number, key: number): string[] | null {
    const p = this.player(seat);
    const e = p.run && this.here(p).creatures.find((x) => x.key === key);
    return e ? creatureDeck(e.cardId, new Rng(e.key * 7919 + 17), this.scene(p).tier) : null;
  }
  /**
   * Battle a husk for its card. Nothing is at stake but the husk: win and it is bound to your deck for free; lose (or
   * stall) and it leaves the area, no longer there to bind. The match is played by the UI (human) or simulated (bots).
   */
  startBattle(seat: number, key: number): { deck: string[]; name: string } | null {
    const p = this.player(seat);
    const e = this.here(p).creatures.find((x) => x.key === key);
    if (!e || e.bound || e.fought || p.run!.done) return null;
    e.fought = true;
    const c = getCard(e.cardId);
    p.run!.log.push(`You challenge ${c.name}.`);
    this.emit();
    return { deck: this.wildDeck(seat, key)!, name: `${c.name} (wild)` };
  }
  /** `won`: true, false, or 'draw' (agreed or stalled): anything but a win and the husk leaves. */
  endBattle(seat: number, key: number, won: boolean | 'draw') {
    const p = this.player(seat), run = p.run!;
    const e = this.here(p).creatures.find((x) => x.key === key)!;
    const name = getCard(e.cardId).name;
    if (won === true) {
      e.beaten = true;
      e.bound = true;
      p.deck.push(e.cardId);
      run.bound.push(e.cardId);
      p.skill += EMPOWER_PER_BATTLE;
      this.claimBounty(p, e.cardId);
      run.log.push(`You defeat ${name} and bind it to your deck (+${EMPOWER_PER_BATTLE} empowerment).`);
    } else {
      const here = this.here(p);
      here.creatures = here.creatures.filter((x) => x.key !== key);
      run.log.push(`${won === 'draw' ? `You and ${name} fight to a standstill` : `${name} beats you`}, and it slips away into the wilds.`);
    }
    this.afterSpend(p);
  }

  // ───────────── Challenging another player's shade ─────────────
  // Players exploring the same scene can see each other. One may challenge another's shade: the challenged player is
  // never interrupted (a bot plays their deck), and only the challenger has anything at stake.
  /** Why this challenge can't be made now (or null if it can). */
  cannotChallenge(seat: number, target: number, wager: number): string | null {
    const p = this.player(seat), t = this.player(target);
    if (!p?.run || p.recalled || p.run.done) return 'Your soul is not out in the wilds.';
    if (!t || target === seat || !t.run || t.recalled || (!t.human && t.run.done) || t.run.scene !== p.run.scene) return 'They are not here.';
    if (p.run.pending.length) return 'Finish your current choice first.';
    if (p.run.challenged?.includes(target)) return `You have already challenged ${t.name} this run.`;
    if (!Number.isInteger(wager) || wager < CHALLENGE_RATE) return `Wager at least ${CHALLENGE_RATE} soul.`;
    if (wager > p.soul) return "You don't have that much soul energy.";
    if (!this.deckFor(target).length) return 'Their shade has no deck to fight with.';
    return null;
  }
  /** Start a challenge (nothing is paid now: the wager is lost only if the challenger loses). Returns the shade's deck. */
  startChallenge(seat: number, target: number, wager: number): { deck: string[]; name: string } | null {
    if (this.cannotChallenge(seat, target, wager)) return null;
    const p = this.player(seat), t = this.player(target);
    (p.run!.challenged ??= []).push(target);
    p.run!.log.push(`You wager ${wager} soul and challenge ${t.name}'s shade.`);
    this.emit();
    return { deck: [...this.deckFor(target)], name: `${t.name}'s shade` };
  }
  /** A challenge is over. Win: challengeGain(wager) empowerment. Lose: the wager is paid. */
  endChallenge(seat: number, target: number, wager: number, won: boolean | 'draw') {
    const p = this.player(seat), t = this.player(target);
    const run = p.run;
    if (!run) return;
    const gain = challengeGain(wager);
    if (won === 'draw') run.log.push(`You and ${t.name}'s shade fight to a standstill. You keep your ${wager} soul wager.`);
    else if (won) {
      p.skill += gain;
      run.log.push(`You defeat ${t.name}'s shade (+${gain} empowerment${gain === 1 ? '' : 's'}).`);
    } else if (this.knows(p, 'warbinding') && !run.warUsed) {
      run.warUsed = true;
      run.log.push(`${t.name}'s shade beats you, but War Binding holds: your ${wager} soul wager is not paid.`);
    } else {
      this.spend(p, wager);
      run.log.push(`${t.name}'s shade beats you. You lose your ${wager} soul wager.`);
    }
    // The challenged player hears about it afterwards.
    t.run?.log.push(won === 'draw' ? `${p.name} challenged your shade to a standstill.` : won ? `${p.name} challenged your shade and won.` : `${p.name} challenged your shade and lost ${wager} soul.`);
    this.afterSpend(p);
    this.emit();
  }

  // ───────────── Scenarios ─────────────
  /** Whether a scenario can be engaged this way right now, and why not. */
  canEngage(seat: number, idx: number, o: EngageOpts = {}): string | null {
    const p = this.player(seat);
    const slot = this.here(p).scenarios[idx];
    if (p.run!.done) return 'Your soul has been recalled.';
    if (!slot || slot.done) return 'Already done.';
    if (p.run!.pending.length) return 'Finish your current choice first.';
    const k = getScenario(slot.id).kind;
    const cost = k.t === 'gamble' ? (o.stake ?? 0) : k.cost;
    if (k.t === 'gamble' && cost < 1) return 'Stake at least 1 soul.';
    if (cost > p.soul) return `Needs ${cost} soul energy.`;
    if (k.t === 'trial' && !o.force && !(o.spell && p.deck.includes(o.spell) && schoolSpells(k.school).includes(o.spell))) return `Needs a ${SCHOOLS[k.school].name} spell in your deck.`;
    if (k.t === 'champion' && !(o.creature && p.deck.includes(o.creature) && getCard(o.creature).type === 'creature')) return 'Choose a husk from your deck.';
    return null;
  }

  engage(seat: number, idx: number, o: EngageOpts = {}): ScenarioResult | null {
    if (this.canEngage(seat, idx, o)) return null;
    const p = this.player(seat), run = p.run!;
    const slot = this.here(p).scenarios[idx];
    const def = getScenario(slot.id);
    const k = def.kind;
    const res: ScenarioResult = { text: '', lines: [] };
    slot.done = true;
    switch (k.t) {
      case 'shrine':
        this.spend(p, k.cost);
        res.text = `You offer ${k.cost} soul. The ${def.name} reveals its workings.`;
        this.apply(p, { kind: 'spellChoice', n: k.offer }, res);
        break;
      case 'trial': {
        this.spend(p, k.cost);
        const ok = o.force ? this.lucky(p, k.forceChance) : true;
        res.won = ok;
        res.text = o.force
          ? (ok ? 'You force your way through without the right magic — and it works!' : 'You try to force it without the right magic. It goes badly.')
          : `You weave ${getCard(o.spell!).name}. The way opens.`;
        for (const r of ok ? k.win : k.fail) this.apply(p, r, res);
        break;
      }
      case 'champion': {
        this.spend(p, k.cost);
        const pool = regionCreatures(def.region).filter((c) => !isAvatar(c) && !c.legendary);
        const foe = this.luckyPick(p, pool, pool.map((c) => encounterWeight(c, this.scene(p).tier)), (c) => -(c.power ?? 0)); // Lucky: the weaker foe
        const mine = getCard(o.creature!);
        const mp = mine.power ?? 0, fp = (foe.power ?? 0) + k.bonus;
        res.revealed = foe.id;
        res.won = mp >= fp;
        res.text = `${foe.name} emerges (${fp} power${k.bonus ? `, with +${k.bonus} on home ground` : ''}). Your ${mine.name} (${mp} power) ${res.won ? 'defeats it!' : 'is overwhelmed and lost.'}`;
        if (res.won) for (const r of k.win) this.apply(p, r, res);
        else this.loseCard(p, mine.id, res);
        break;
      }
      case 'search': {
        this.spend(p, k.cost);
        const row = this.luckyPick(p, k.table, k.table.map((r) => r.w), (r) => r.out.reduce((a, x) => a + rewardValue(x), 0));
        res.text = row.text;
        for (const r of row.out) this.apply(p, r, res);
        break;
      }
      case 'gamble': {
        const n = o.stake!;
        this.spend(p, n);
        res.won = this.lucky(p, k.odds);
        res.text = res.won ? `Fortune smiles: your ${n} soul comes back doubled.` : `Your ${n} soul is swallowed.`;
        if (res.won) this.apply(p, { kind: 'soul', n: n * 2 }, res);
        break;
      }
    }
    slot.result = [res.text, ...res.lines].join(' ');
    run.log.push(`${def.name}: ${slot.result}`);
    this.afterSpend(p);
    return res;
  }

  private loseCard(p: CPlayer, id: string, res: ScenarioResult) {
    const k = p.deck.indexOf(id);
    if (k < 0) return;
    p.deck.splice(k, 1);
    this.syncBuild(p);
    p.run!.lost.push(id);
    res.lines.push(`${getCard(id).name} is lost from your deck.`);
  }

  /** Apply one reward or penalty. */
  apply(p: CPlayer, r: Reward, res: ScenarioResult) {
    const run = p.run!;
    const region = WORLD[run.scene].region;
    switch (r.kind) {
      case 'soul': p.soul += r.n; res.lines.push(`+${r.n} soul energy.`); break;
      case 'loseSoul': this.spend(p, r.n); res.lines.push(`−${r.n} soul energy.`); break;
      case 'skill': p.skill += r.n; res.lines.push(`+${r.n} empowerment${r.n > 1 ? 's' : ''}.`); break;
      case 'spell': {
        const id = rarePick(this.rng, this.spellPool(region, r.school));
        p.deck.push(id); run.gained.push(id);
        res.lines.push(`${getCard(id).name} joins your deck.`);
        break;
      }
      case 'spellChoice': {
        const options = rareSample(this.rng, this.spellPool(region), r.n);
        if (p.human) { run.pending.push({ kind: 'spellChoice', options }); res.lines.push('Choose a spell to add to your deck.'); }
        else this.pickSpell(p.seat, options.reduce((a, b) => (this.botWant(p, a) >= this.botWant(p, b) ? a : b)));
        break;
      }
      case 'purge':
        if (p.deck.length <= DECK_SIZE) break;
        if (p.human) { run.pending.push({ kind: 'purge' }); res.lines.push('Choose a card to remove from your deck.'); }
        else this.removeCard(p.seat, p.deck.reduce((lo, id) => (this.botWant(p, id) < this.botWant(p, lo) ? id : lo), p.deck[0]));
        break;
      case 'debuff':
        if (r.debuff === 'drained') p.drainedNext = true;
        else if (!run.debuffs.includes(r.debuff)) run.debuffs.push(r.debuff);
        res.lines.push(`${DEBUFFS[r.debuff].name}: ${DEBUFFS[r.debuff].text}`);
        break;
      case 'loseCard':
        if (p.deck.length > DECK_SIZE) this.loseCard(p, this.rng.pick(p.deck), res);
        break;
    }
  }
  /** Spells a scenario can grant: mostly the scene's region, sometimes the Acropolis. */
  spellPool(region: WorldRegion, school?: School): string[] {
    if (school) return schoolSpells(school);
    return [...regionSpells(region).map((c) => c.id), ...regionSpells(region).map((c) => c.id), ...BASIC_SPELLS]
      .filter((id) => (getCard(id).cost ?? 0) <= 6);
  }
  pickSpell(seat: number, cardId: string) {
    const p = this.player(seat), run = p.run!;
    if (p.human) run.pending = run.pending.filter((x) => x.kind !== 'spellChoice' || !x.options.includes(cardId));
    p.deck.push(cardId); run.gained.push(cardId);
    run.log.push(`${getCard(cardId).name} joins your deck.`);
    this.afterSpend(p);
  }
  removeCard(seat: number, cardId: string) {
    const p = this.player(seat), run = p.run!;
    const k = p.deck.indexOf(cardId);
    if (k >= 0) { p.deck.splice(k, 1); this.syncBuild(p); run.removed.push(cardId); run.log.push(`${getCard(cardId).name} is removed from your collection.`); }
    const pi = run.pending.findIndex((x) => x.kind === 'purge');
    if (pi >= 0) run.pending.splice(pi, 1);
    this.afterSpend(p);
  }

  /** Leave the wilds early, forfeiting any soul energy left. */
  /** Leave the wilds early, by choice: straight back to the Acropolis. */
  returnHome(seat: number) {
    const p = this.player(seat);
    p.soul = 0;
    this.afterSpend(p);
    if (p.human) this.recall(seat);
  }

  /**
   * When the last soul energy is spent the run is over, but the human stays in the scene: whatever just happened
   * (a scenario's result, a battle's outcome) is shown first, then the UI announces the recall and calls `recall`.
   */
  afterSpend(p: CPlayer) {
    const run = p.run!;
    if (p.soul <= 0 && !run.pending.length && !run.done) {
      run.done = true;
      run.log.push('Your soul energy is spent. Your soul is recalled to the Acropolis.');
    }
    this.emit();
  }
  /** A human's spent soul arrives back at the Acropolis. When every human is back, the bots finish their runs, then the duels begin. */
  recall(seat: number) {
    const p = this.player(seat);
    if (!p.human || !p.run?.done || this.s.phase !== 'explore') return;
    p.recalled = true;
    // Home early: build your deck while the others finish. When the last soul is home, deck building begins for real.
    if (this.humans.every((h) => h.recalled)) this.startPrep('duels');
    this.emit();
  }

  // ───────────── Bot players ─────────────
  /** Finish a bot's run (it may already be under way: bots explore alongside the humans, see walkBots). */
  async botRun(seat: number) {
    for (let guard = 0; guard < 80; guard++) if (!(await this.botStep(seat))) break;
    const run = this.player(seat).run as RunState | null; // the steps above set it
    if (run && !run.done) this.returnHome(seat);
    // Home: turn this run's empowerment into playsets of what it brought back.
    const p = this.player(seat);
    if (!p.human) this.botConjure(p);
  }
  /**
   * The bots explore while the humans do, so a human can meet (and challenge) their shades: each time a human sets
   * out or takes a path, every bot still out takes its next path, settling whatever it finds first. Whatever is left
   * of their runs is finished in prep (runBots).
   */
  private walksOwed = 0;
  async walkBots() {
    this.walksOwed++;
    if (this.busy.has('walk')) return; // the walk under way picks this one up
    this.busy.add('walk');
    try {
      while (this.walksOwed > 0) {
        this.walksOwed--;
        if (this.s.phase !== 'region' && this.s.phase !== 'explore') { this.walksOwed = 0; break; }
        for (const p of this.s.players) {
          if (p.human || p.run?.done || (this.s.phase !== 'region' && this.s.phase !== 'explore')) continue;
          const steps = p.run?.trail.length ?? 0;
          for (let guard = 0; guard < 20; guard++) {
            if (!(await this.botStep(p.seat))) break;
            if ((this.player(p.seat).run?.trail.length ?? 0) > steps) break; // arrived somewhere new
          }
        }
        this.emit();
      }
    } finally { this.busy.delete('walk'); }
  }
  /**
   * One decision of a run, made the way a bot would: pick a region, settle a pending choice, bind or battle a husk,
   * try a scenario, or take a path. Online, this plays for a player whose time ran out. False when the run is over.
   */
  async botStep(seat: number): Promise<boolean> {
    const p = this.player(seat);
    const theme = getTheme(p.theme);
    if (!p.run) { this.chooseRegion(seat, theme?.region ?? this.rng.pick(WORLD_REGIONS)); return true; }
    const run = p.run;
    if (run.done) return false;
    const pend = run.pending[0];
    if (pend?.kind === 'spellChoice') { this.pickSpell(seat, pend.options.reduce((a, b) => (this.botWant(p, a) >= this.botWant(p, b) ? a : b))); return true; }
    if (pend?.kind === 'purge') { const worst = [...p.deck].sort((a, b) => this.botWant(p, a) - this.botWant(p, b))[0]; this.removeCard(seat, worst); return true; }
    if (await this.botCreatures(p)) return true;
    if (this.botScenario(p, this.here(p))) return true;
    // Only exits it can afford; climbing only with soul to spare for what waits higher up. A bot with a theme stays
    // in its theme's region, new areas first.
    const exits = (Object.entries(this.scene(p).exits) as [Exit, string][])
      .filter(([x]) => this.travelCost(p, x) <= p.soul && (x !== 'up' || p.soul >= this.travelCost(p, x) + 4));
    const score = ([x, to]: [Exit, string]) => (run.scenes[to] ? 0 : 4) + (theme && WORLD[to].region === theme.region ? 3 : 0) - (x === 'up' ? 1 : 0) + this.rng.next() * 2;
    const best = [...exits].sort((a, b) => score(b) - score(a))[0];
    if (!best || !this.travel(seat, best[0])) { run.pending = []; this.returnHome(seat); return false; }
    return true;
  }
  /**
   * How much a card is worth to this bot: to its theme if it has one, else its measured strength. A theme card it
   * already owns is worth little more: the rest of the playset is conjured (BOT_CONJURE each).
   */
  botWant(p: CPlayer, id: string) {
    const theme = getTheme(p.theme), v = want(theme, id);
    return theme?.copies.has(id) && p.deck.includes(id) ? Math.min(v, 1) : v;
  }
  private async botCreatures(p: CPlayer): Promise<boolean> {
    const live = this.here(p).creatures.filter((e) => !e.bound);
    const theme = getTheme(p.theme);
    live.sort((x, y) => this.botWant(p, y.cardId) - this.botWant(p, x.cardId));
    for (const e of live) {
      const cost = this.costNow(p.seat, e);
      if (theme) {
        // A husk its theme wants is bound when it can be afforded (keeping a soul to move on); the rest are battled
        // for, which is free: a win brings the card and empowerment either way.
        // (A target card it doesn't own yet is worth most of its soul: one copy, and the rest are conjured.)
        const missing = theme.copies.has(e.cardId) && !p.deck.includes(e.cardId);
        const central = this.botWant(p, e.cardId) >= 3;
        if ((missing && cost <= p.soul - 1) || (central && cost <= Math.min(p.soul - 1, 6))) return this.bind(p.seat, e.key);
        if (!e.fought) {
          const b = this.startBattle(p.seat, e.key)!;
          const won = (await simulateMatch(this.deckFor(p.seat), b.deck, this.rng.int(2 ** 31), undefined, WORLD[p.run!.scene].region)) === 0;
          this.endBattle(p.seat, e.key, won);
          return true;
        }
        continue;
      }
      if (cost <= Math.min(p.soul, 2)) return this.bind(p.seat, e.key);
      // Battling is free, but a husk that isn't beaten leaves: bind what it can afford, battle for the rest.
      if (cost <= Math.min(p.soul, 4) && this.rng.chance(0.5)) return this.bind(p.seat, e.key);
      if (!e.fought && this.rng.chance(0.8)) {
        const b = this.startBattle(p.seat, e.key)!;
        const won = (await simulateMatch(this.deckFor(p.seat), b.deck, this.rng.int(2 ** 31), undefined, WORLD[p.run!.scene].region)) === 0;
        this.endBattle(p.seat, e.key, won);
        return true;
      }
      if (cost <= Math.min(p.soul, 4)) return this.bind(p.seat, e.key);
    }
    return false;
  }
  private botScenario(p: CPlayer, here: SceneState): boolean {
    for (let i = 0; i < here.scenarios.length; i++) {
      const slot = here.scenarios[i];
      if (slot.done) continue;
      const k = getScenario(slot.id).kind;
      if (k.t === 'shrine' && p.soul >= k.cost + 1) return !!this.engage(p.seat, i);
      if (k.t === 'trial') {
        const spell = p.deck.find((id) => schoolSpells(k.school).includes(id));
        if (spell && p.soul >= k.cost) return !!this.engage(p.seat, i, { spell });
      }
      if (k.t === 'champion' && p.soul >= k.cost) {
        const best = p.deck.filter((id) => getCard(id).type === 'creature').sort((a, b) => (getCard(b).power ?? 0) - (getCard(a).power ?? 0))[0];
        if (best && (getCard(best).power ?? 0) >= 4 + k.bonus && this.rng.chance(0.6)) return !!this.engage(p.seat, i, { creature: best });
      }
      if (k.t === 'search' && p.soul >= k.cost + 1 && this.rng.chance(0.5)) return !!this.engage(p.seat, i);
      if (k.t === 'gamble' && p.soul >= 4 && this.rng.chance(0.3)) return !!this.engage(p.seat, i, { stake: 2 });
    }
    return false;
  }

  /** The bots go out on their runs (while the humans build their decks), then the duels can begin. */
  async runBots(onProgress?: (seat: number) => void) {
    const key = `bots-${this.s.round}`;
    const legacy = this.s.phase === 'others';
    if (this.busy.has(key) || this.s.botsDone === this.s.round || (this.s.phase !== 'prep' && !legacy)) return;
    this.busy.add(key);
    while (this.busy.has('walk')) await tick(); // let the bots finish the step they're taking
    for (const p of this.s.players) if (!p.human) { onProgress?.(p.seat); await this.botRun(p.seat); await tick(); }
    this.s.botsDone = this.s.round;
    if (legacy) this.startDuels(); else this.maybeEndPrep();
    this.emit();
  }

  // ───────────── Duels ─────────────
  pair(seats: number[], avoidRepeats: boolean): Duel[] {
    const pool = this.rng.shuffled(seats);
    // With an odd number, someone sits out: one of those with the fewest byes so far.
    const fewest = Math.min(...pool.map((x) => this.player(x).byes));
    const byes: (number | null)[] = pool.length % 2 ? pool.filter((x) => this.player(x).byes === fewest) : [null];
    // Every bye and every way to pair up the rest is tried (at most a few hundred, with 8 players): the one with the
    // fewest rematches wins (in the shuffled order, among equals), and a rematch of last duel's pairing counts extra,
    // so when one can't be avoided it is never back to back. A greedy pick can leave the last two players with a
    // rematch that a different bye or pairing would have avoided.
    let best: { bye: number | null; pairs: [number, number][] } = { bye: byes[0], pairs: [] };
    let bestCost = Infinity;
    const last = (x: number) => this.player(x).faced[this.player(x).faced.length - 1];
    const cost = (a: number, b: number) => (avoidRepeats ? this.timesFaced(a, b) + (last(a) === b || last(b) === a ? 3 : 0) : 0);
    const search = (bye: number | null, left: number[], acc: [number, number][], c: number) => {
      if (c >= bestCost) return;
      if (!left.length) { best = { bye, pairs: [...acc] }; bestCost = c; return; }
      const [a, ...rest] = left;
      for (const b of rest) search(bye, rest.filter((x) => x !== b), [...acc, [a, b]], c + cost(a, b));
    };
    for (const bye of byes) search(bye, pool.filter((x) => x !== bye), [], 0);
    const duels: Duel[] = [];
    if (best.bye !== null) {
      this.player(best.bye).byes++;
      duels.push({ a: best.bye, b: null, winner: best.bye, human: false });
    }
    for (const [a, b] of best.pairs) duels.push({ a, b, winner: null, human: this.player(a).human || this.player(b).human });
    return duels;
  }
  private timesFaced(a: number, b: number) { return this.player(a).faced.filter((x) => x === b).length; }

  startDuels() {
    this.s.phase = 'duels';
    this.s.duels = this.pair(this.s.players.map((p) => p.seat), true);
    for (const d of this.s.duels) if (d.b === null) this.log(`${this.player(d.a).name} has no opponent this round (bye).`);
    this.emit();
  }
  /** Simulate every duel that doesn't involve the human. */
  async simulateDuels(list: Duel[]) {
    if (this.busy.has('duels')) return;
    this.busy.add('duels');
    try {
      for (const d of list) {
        if (d.winner !== null || d.human || d.b === null) continue;
        d.winner = await this.simulateDuel(d.a, d.b);
        await tick();
      }
    } finally { this.busy.delete('duels'); }
    this.emit();
  }
  async simulateDuel(a: number, b: number): Promise<number> {
    for (let tries = 0; tries < 3; tries++) {
      const w = await simulateMatch(this.deckFor(a), this.deckFor(b), this.rng.int(2 ** 31)); // duels: neutral ground, no home bonus
      if (w !== 'draw') return w === 0 ? a : b;
    }
    return this.rng.chance(0.5) ? a : b;
  }
  /** This seat's duel still to be fought, if any. */
  humanDuel(list: Duel[], seat = this.me) { return list.find((d) => (d.a === seat || d.b === seat) && d.b !== null && d.winner === null) ?? null; }
  opponentOf(d: Duel, seat = this.me) { return d.a === seat ? d.b! : d.a; }
  recordHumanDuel(list: Duel[], winner: number | 'draw', seat = this.me) { const d = this.humanDuel(list, seat); if (!d) return; d.winner = winner; this.emit(); }

  /** All duels are decided: award champion points and move on. */
  finishDuels() {
    for (const d of this.s.duels) {
      if (d.b === null) continue;
      this.player(d.a).faced.push(d.b); this.player(d.b).faced.push(d.a);
      if (typeof d.winner === 'number') {
        const w = this.player(d.winner);
        w.champ++;
        this.empowerLoser(d.winner === d.a ? d.b : d.a);
        this.log(`${w.name} defeats ${this.player(d.winner === d.a ? d.b : d.a).name} (${w.champ} champion point${w.champ === 1 ? '' : 's'}).`);
      } else this.log(`${this.player(d.a).name} and ${this.player(d.b).name} fight to a standstill.`);
    }
    const top = this.s.players.filter((p) => p.champ >= CHAMPION_POINTS).map((p) => p.seat);
    if (top.length === 1) this.crown(top[0]);
    else if (top.length > 1) {
      this.s.finalists = top;
      this.s.bracket = this.pair(top, false);
      this.startPrep('finals');
      this.log(`${top.map((x) => this.player(x).name).join(', ')} all reach ${CHAMPION_POINTS} points: a standoff for the crown!`);
    } else this.startRound();
    this.emit();
  }

  /** A knockout round of the standoff is decided: advance winners until one remains. */
  finishBracketRound() {
    const winners = this.s.bracket.map((d) => d.winner).filter((w): w is number => typeof w === 'number');
    for (const d of this.s.bracket) if (typeof d.winner === 'number' && d.b !== null) this.empowerLoser(d.winner === d.a ? d.b : d.a);
    this.log(`Standoff: ${winners.map((w) => this.player(w).name).join(', ')} advance${winners.length === 1 ? 's' : ''}.`);
    if (winners.length === 1) this.crown(winners[0]);
    else { this.s.bracket = this.pair(winners, false); this.startPrep('finals'); }
    this.emit();
  }

  /** Beating or binding this run's bounty husk pays out once. */
  claimBounty(p: CPlayer, cardId: string) {
    const run = p.run;
    if (!run || run.bountyClaimed || run.bounty !== cardId) return;
    run.bountyClaimed = true;
    p.skill += BOUNTY_EMPOWER;
    run.log.push(`Bounty claimed: ${getCard(cardId).name}! (+${BOUNTY_EMPOWER} empowerment)`);
  }

  /** Losing a champion match (a duel or a standoff round) is a hard lesson: +${EMPOWER_PER_DUEL_LOSS} empowerment. */
  empowerLoser(seat: number) {
    const p = this.player(seat);
    p.skill += EMPOWER_PER_DUEL_LOSS;
    if (p.human) this.log(`${p.name} gain${p.name === 'You' ? '' : 's'} ${EMPOWER_PER_DUEL_LOSS} empowerment from the defeat.`);
  }

  /**
   * Spend empowerment equal to the copies you own of a card to conjure one more. Bots pay a flat BOT_CONJURE per copy,
   * but only up to BOT_CONJURE_MAX copies of a card.
   */
  conjure(seat: number, cardId: string): boolean {
    const p = this.player(seat);
    const owned = p.deck.filter((id) => id === cardId).length;
    if (!owned) return false; // only cards you own can be conjured
    if (!p.human && owned >= BOT_CONJURE_MAX) return false;
    const cost = p.human ? conjureCost(owned, isRareCard(cardId)) : BOT_CONJURE;
    if (p.skill < cost) return false;
    p.skill -= cost;
    p.deck.push(cardId);
    this.log(`${p.name} conjure${p.human ? '' : 's'} another ${getCard(cardId).name} (−${cost} empowerment).`);
    this.emit();
    return true;
  }

  crown(seat: number) {
    this.s.champion = seat;
    this.log(`★ ${this.player(seat).name} ${seat === 0 ? 'are' : 'is'} crowned Champion of the Acropolis!`);
    // Prize packs: the Champion picks 3, everyone else one per champion point. Bots open theirs straight away.
    const packsFor = (p: CPlayer) => (p.seat === seat ? CHAMPION_PACKS : p.champ);
    for (const p of this.s.players) {
      if (p.human) continue;
      for (let k = 0; k < packsFor(p); k++) {
        const pack = openPrizePack(this.botPackChoice(p), this.rng);
        this.log(`${p.name} opens ${PACK_SET_NAMES[pack.set]} pack: ${pack.cards.map((id) => getCard(id).name).join(', ')}.`);
      }
    }
    for (const p of this.humans) {
      p.prizes = { left: packsFor(p), opened: [] };
      p.prizesDone = packsFor(p) === 0;
      if (p.prizesDone) this.onFinished(p.seat); // nothing to open: done already
    }
    this.s.prizes = this.human.prizes;
    this.s.phase = this.humans.every((p) => p.prizesDone) ? 'over' : 'reward';
  }
  /** A bot opens packs from the set it drew most of its deck from. */
  private botPackChoice(p: CPlayer): PackSet {
    const counts = new Map<PackSet, number>();
    for (const id of p.deck) { const r = getCard(id).region as PackSet; counts.set(r, (counts.get(r) ?? 0) + 1); }
    const sets = [...counts].sort((a, b) => b[1] - a[1]).map(([r]) => r);
    return this.rng.chance(0.6) && sets.length ? sets[0] : this.rng.pick(PACK_SETS);
  }
  /** A human opens one of their prize packs; its cards join their permanent collection. */
  openPrize(set: PackSet, seat = this.me): OpenedPack | null {
    const p = this.player(seat);
    const pr = p?.prizes;
    if (this.s.phase !== 'reward' || !pr || pr.left <= 0 || !PACK_SETS.includes(set)) return null;
    const pack = openPrizePack(set, this.rng);
    pr.left--;
    this.onPrize(seat, pack);
    pr.opened.push(pack);
    this.log(`${p.name} open${p.name === 'You' ? '' : 's'} ${PACK_SET_NAMES[set]} pack: ${pack.cards.map((id) => getCard(id).name).join(', ')}.`);
    this.emit();
    return pack;
  }
  /** Done opening packs. The game is over once every human is done. */
  finishPrizes(seat = this.me) {
    const p = this.player(seat);
    if (this.s.phase !== 'reward' || !p?.prizes || p.prizes.left > 0 || p.prizesDone) return;
    p.prizesDone = true;
    this.onFinished(seat);
    if (this.humans.every((h) => h.prizesDone)) this.s.phase = 'over';
    this.emit();
  }
}

export const regionName = (r: WorldRegion) => ({ Bloodflats: 'The Bloodflats', DarkForest: 'The Dark Forest', Peaks: 'The Frozen Peaks', Vast: 'The Vast' })[r];
const tick = () => new Promise((r) => setTimeout(r, 0));
/**
 * On the server, a simulated match gives way to everything else between turns, so one game's bots never freeze the
 * live battles and moves of every other game. (In a browser it carries straight on, as it always has.)
 */
const nodeImmediate = (globalThis as { setImmediate?: (f: () => void) => void }).setImmediate;
const yieldTurn: () => Promise<void> = nodeImmediate ? () => new Promise((r) => nodeImmediate(() => r())) : () => Promise.resolve();
const countOf = (ids: string[]) => { const m = new Map<string, number>(); for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1); return m; };
/** A bot's deck: its strongest cards, keeping a few spells in the mix. */
export function autoBuild(owned: string[]): string[] {
  return buildDeck(owned, DECK_SIZE);
}

/** Bot vs bot match (both sides use the bot with one-ply search). Returns 0 / 1 / "draw". */
/** `arena`: where it's fought (a wild husk's region; the Acropolis for duels). */
export async function simulateMatch(a: string[], b: string[], seed: number, recycle?: [boolean, boolean], arena?: Region): Promise<PlayerId | 'draw'> {
  const g = Game.create({ decks: [a, b], names: ['A', 'B'], seed, first: (seed & 1) as PlayerId, recycle, arena }, [new BotAgent(), new BotAgent()]);
  await g.startAction();
  let guard = 0;
  while (g.s.winner === null && guard++ < 220) {
    await runBotTurn(g, g.s.active, 0, 1); // one-ply search: fast enough for background games
    await yieldTurn();
  }
  return g.s.winner ?? 'draw';
}

// ───────────── Permanent collection ─────────────
// v2: the collection was wiped (v1 held cards nobody earned); only prize-pack cards count from here on.
const COLLECTION_KEY = 'hollowlands.collection.v2';
try { localStorage.removeItem('hollowlands.collection.v1'); } catch { /* no storage (tests) */ }
/** The cards you own: your account's (signed in), or this browser's. */
export function loadCollection(): Record<string, number> {
  const a = currentAccount();
  if (a) return { ...a.collection };
  try { return JSON.parse(localStorage.getItem(COLLECTION_KEY) ?? '{}'); } catch { return {}; }
}
/**
 * Cards join this browser's collection; copies beyond a full playset dissolve into this browser's Pure Soul.
 * (An account's collection only ever grows on the server.)
 */
export function addToCollection(cards: readonly string[]): Added {
  const c = loadCollection();
  const r = addCards(c, cards);
  if (typeof localStorage === 'undefined' || currentAccount()) return r;
  localStorage.setItem(COLLECTION_KEY, JSON.stringify(c));
  if (r.gained) setLocalPureSoul(localPureSoul() + r.gained);
  return r;
}
const PURE_SOUL_KEY = 'hollowlands.puresoul.v1';
/** This browser's Pure Soul (signed out). */
export function localPureSoul(): number { try { return Number(localStorage.getItem(PURE_SOUL_KEY)) || 0; } catch { return 0; } }
export function setLocalPureSoul(n: number) { try { localStorage.setItem(PURE_SOUL_KEY, String(Math.max(0, Math.floor(n)))); } catch { /* no storage */ } }
// This browser's copies beyond a full playset (from before the market) dissolve into Pure Soul, once.
try {
  const c = JSON.parse(localStorage.getItem(COLLECTION_KEY) ?? '{}');
  const ps = dissolveExcess(c);
  if (ps) { localStorage.setItem(COLLECTION_KEY, JSON.stringify(c)); setLocalPureSoul(localPureSoul() + ps); }
} catch { /* no storage (tests) */ }

// ───────────── Save between phases ─────────────
const SAVE_KEY = 'hollowlands.campaign.v3';
export function saveCampaign(c: Campaign | null) {
  if (!c || c.s.phase === 'over') localStorage.removeItem(SAVE_KEY);
  else localStorage.setItem(SAVE_KEY, JSON.stringify(c.s));
}
export function loadCampaign(): Campaign | null {
  try { const raw = localStorage.getItem(SAVE_KEY); return raw ? new Campaign(JSON.parse(raw)) : null; } catch { return null; }
}

// ───────────── Career: what you have achieved across games ─────────────
const CAREER_KEY = 'hollowlands.career.v1';
export interface Career { games: number; crowns: number; bestPoints: number; duels: { won: number; lost: number; drawn: number }; /** Challenge bots beaten (deck ids). */ challenges?: string[] }
const NEW_CAREER = (): Career => ({ games: 0, crowns: 0, bestPoints: 0, duels: { won: 0, lost: 0, drawn: 0 } });
export function loadCareer(): Career {
  try { const c = { ...NEW_CAREER(), ...JSON.parse(readItem(CAREER_KEY) ?? '{}') }; c.duels = { ...NEW_CAREER().duels, ...c.duels }; return c; } catch { return NEW_CAREER(); }
}
/** A finished duel from Duel matchmaking (`challenge`: the challenge bot's deck id, if it was one). */
export function recordDuel(result: 'won' | 'lost' | 'drawn', challenge?: string) {
  if (typeof localStorage === 'undefined') return;
  const c = loadCareer();
  c.duels[result]++;
  if (challenge && result === 'won' && !c.challenges?.includes(challenge)) c.challenges = [...(c.challenges ?? []), challenge];
  writeItem(CAREER_KEY, JSON.stringify(c));
}
/** A finished game: was the human crowned, and how many champion points they ended with. */
export function recordCareer(crowned: boolean, points: number) {
  if (typeof localStorage === 'undefined') return;
  const c = loadCareer();
  c.games++; if (crowned) c.crowns++; c.bestPoints = Math.max(c.bestPoints, points);
  writeItem(CAREER_KEY, JSON.stringify(c));
}
