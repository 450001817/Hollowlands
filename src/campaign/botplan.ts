// What a player bot builds towards. After the draft each bot commits to a theme: one region and one of its plans
// (Horde, Stealth, souls…), with a target deck of 20 cards, mostly the region's, tuned by simulation to win
// (bot-themes.json, from src/bench/theme-optimize.test.ts). It explores that region, binds and battles for the target's
// husks, takes its spells, conjures more copies of its cards, and builds its deck around it, keeping the Acropolis
// cards that still earn their place. No two bots share a theme, and they spread across the regions.
import { CARDS, getCard, isConstructedLegal } from '../game/cards';
import { rating } from '../game/ratings';
import { marginalValue, synergy } from '../game/deckcraft';
import { PLAN_SPELLS, WILD_REGIONS, archetypeOf, fit, isApex, regionCreatures, type Archetype } from './regions';
import { rarityOf } from '../game/power';
import type { WorldRegion } from './world';
import type { Rng } from './rng';
import TUNED_THEMES from './bot-themes.json';

export interface Theme {
  id: string; region: WorldRegion; plan: Archetype;
  /** The 20-card deck the theme aims for. */
  deck: string[];
  /** How often that deck won in tuning (against drafted decks, the challenge decks and the other themes), if measured. */
  wr?: number;
  /** Copies of each card the target deck holds. */
  copies: Map<string, number>;
  /** The target's own regional cards (what its runs bring home) and how central each is (0–1). */
  core: Map<string, number>;
}
export const THEME_DECK = 20;
/** Themes whose tuned deck won less often than this are left to the bots only when nothing else is free. */
export const MIN_THEME_WR = 0.45;
/** At least this many of a theme's 20 cards are its region's. */
export const THEME_REGIONAL = 12;

/**
 * The cards a theme's deck may hold: what a bot can count on collecting by the third round. Its region's husks and
 * spells (not the dragons, avatars and Legendaries that only rarely turn up) and the Acropolis's common and uncommon
 * cards (its rares are rare in draft packs). A bot that does find a rare still plays it: its deck builder decides.
 */
export function themePool(region: WorldRegion): string[] {
  return CARDS.filter((c) => isConstructedLegal(c) && !c.legendary && !(c.type === 'creature' && isApex(c))
    && (c.region === region || (c.region === 'Basics' && rarityOf(c.id) !== 'rare'))).map((c) => c.id);
}
export const copyCap = (id: string) => Math.min(3, getCard(id).maxCopies ?? 3);

/** The (region, plan) pairs a theme can be: a plan at least two of the region's husks follow. */
export function themeKeys(): { id: string; region: WorldRegion; plan: Archetype }[] {
  const out: { id: string; region: WorldRegion; plan: Archetype }[] = [];
  for (const region of WILD_REGIONS) {
    const n = new Map<Archetype, number>();
    for (const c of regionCreatures(region)) if (c.region === region) n.set(archetypeOf(c), (n.get(archetypeOf(c)) ?? 0) + 1);
    for (const [plan, k] of n) if (k >= 2) out.push({ id: `${region}:${plan}`, region, plan });
  }
  return out;
}

/**
 * A theme's starting deck before tuning: the region's cards that best serve the plan (two copies of each, one of a
 * Legendary) up to THEME_REGIONAL, then the Acropolis cards that most improve it.
 */
export function seedDeck(region: WorldRegion, plan: Archetype): string[] {
  const reps = regionCreatures(region).filter((c) => c.region === region && archetypeOf(c) === plan).sort((a, b) => rating(b.id) - rating(a.id));
  const rep = reps[0];
  const pool = themePool(region);
  const score = (id: string) => {
    const c = getCard(id);
    const planFit = c.type === 'spell' ? (PLAN_SPELLS[plan].includes(id) ? 6 : 0) : Math.max(...reps.map((r) => fit(plan, r, c)), rep ? fit(plan, rep, c) : 0);
    return planFit + (rating(id) - 50) * 0.5 + (reps.some((r) => r.id === id) ? 4 : 0);
  };
  const deck: string[] = [];
  for (const id of pool.filter((x) => getCard(x).region === region).sort((a, b) => score(b) - score(a))) {
    for (let k = 0; k < Math.min(2, copyCap(id)) && deck.length < THEME_REGIONAL; k++) deck.push(id);
    if (deck.length >= THEME_REGIONAL) break;
  }
  const basics = pool.filter((x) => getCard(x).region === 'Basics');
  while (deck.length < THEME_DECK) {
    const options = basics.filter((id) => deck.filter((x) => x === id).length < copyCap(id));
    deck.push(options.reduce((a, b) => (marginalValue(b, deck) > marginalValue(a, deck) ? b : a)));
  }
  return deck;
}

let THEMES: Theme[] | null = null;
export function themes(): Theme[] {
  if (THEMES) return THEMES;
  // (An entry with no deck: tuning didn't beat the seed, so the seed is used; its win rate is still recorded.)
  const tuned = TUNED_THEMES as Record<string, { deck: string[]; wr: number }>;
  THEMES = themeKeys().map(({ id, region, plan }) => {
    const deck = tuned[id]?.deck.length ? tuned[id].deck : seedDeck(region, plan);
    const wr = tuned[id]?.wr;
    const copies = new Map<string, number>();
    for (const x of deck) copies.set(x, (copies.get(x) ?? 0) + 1);
    const core = new Map([...copies].filter(([x]) => getCard(x).region === region).map(([x, n]) => [x, n / copyCap(x)]));
    return { id, region, plan, deck, wr, copies, core };
  });
  return THEMES;
}
export const getTheme = (id: string | undefined) => themes().find((t) => t.id === id);

/** How much a card is worth to a bot building `theme`: the target's cards most (its regional ones above all). */
export function want(theme: Theme | undefined, id: string): number {
  const base = (rating(id) - 50) * 0.1;
  if (!theme) return base;
  let syn = 0;
  for (const [c, n] of theme.copies) syn += synergy(id, c) * n;
  return base + (theme.core.get(id) ?? 0) * 6 + (theme.copies.has(id) ? 2 : 0) + Math.min(3, syn * 0.15);
}

/** The bonus a theme's target cards get when the bot builds its deck: enough to tip close calls towards the theme. */
export function preferFor(theme: Theme | undefined): Map<string, number> | undefined {
  return theme && new Map([...theme.copies].map(([id]) => [id, (theme.core.get(id) ?? 0.3) * 2.5]));
}

/**
 * Themes for the bots (by seat), each fitting what it drafted, none shared, and spread over the regions while there
 * are regions to spare. `taken`: themes already held (bots that already have one).
 */
export function assignThemes(bots: { seat: number; owned: string[] }[], rng: Rng, taken: string[] = []): Map<number, string> {
  const all = themes();
  const out = new Map<number, string>();
  const used = new Set(taken);
  for (const b of rng.shuffled(bots)) {
    const per = new Map<WorldRegion, number>();
    for (const id of used) { const r = getTheme(id)!.region; per.set(r, (per.get(r) ?? 0) + 1); }
    const score = (t: Theme) => {
      // How much of its target deck it drafted already, and a push away from crowded regions.
      let fit = 0;
      for (const x of new Set(b.owned)) fit += Math.min(t.copies.get(x) ?? 0, b.owned.filter((y) => y === x).length);
      return fit * 0.5 + (t.wr ?? 0.5) * 10 - (per.get(t.region) ?? 0) * 6 + rng.next() * 3;
    };
    // Never a theme that tuning found weak, while there are others.
    const open = all.filter((t) => !used.has(t.id));
    const strong = open.filter((t) => (t.wr ?? 0.5) >= MIN_THEME_WR);
    const pick = (strong.length ? strong : open).sort((x, y) => score(y) - score(x))[0] ?? rng.pick(all);
    used.add(pick.id);
    out.set(b.seat, pick.id);
  }
  return out;
}
