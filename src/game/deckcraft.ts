// How the bots judge cards while drafting and building decks: measured card strength (ratings.ts) plus synergy with
// the cards already chosen — Horde tribes, a sensible number of spells, enough Soul Value to pay for them, and the
// pairings that simulation found work together (the tuned wild decks and the challenge decks, see `synergy`).
import { getCard } from './cards';
import { rating } from './ratings';
import { CHALLENGE_DECKS } from './decks';
import TUNED_WILD from '../campaign/wild-decks.json';
import TUNED_THEMES from '../campaign/bot-themes.json';
import type { CardDef } from './types';

// ───────────── Learned synergy ─────────────
// Every deck tuned by simulation (each wild husk's tier 2 and 3 decks and each bot theme's deck, hill-climbed to win)
// and every challenge deck
// is evidence of which cards work together. Two cards that share such decks more often than their own frequency
// predicts (pointwise mutual information, damped where the evidence is thin) have synergy.
let SYN: Map<string, number> | null = null;
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
function learnSynergy(): Map<string, number> {
  const decks: string[][] = [];
  for (const t of Object.values(TUNED_WILD as Record<string, { t2?: string[]; t3?: string[] }>)) for (const d of [t.t2, t.t3]) if (d?.length) decks.push([...new Set(d)]);
  for (const d of CHALLENGE_DECKS) for (let k = 0; k < 3; k++) decks.push([...new Set(d.cards)]); // hand-built and proven: weigh them more
  for (const t of Object.values(TUNED_THEMES as Record<string, { deck: string[] }>)) if (t.deck.length) for (let k = 0; k < 3; k++) decks.push([...new Set(t.deck)]); // full 20-card decks
  const freq = new Map<string, number>(), co = new Map<string, number>();
  for (const d of decks) {
    for (const a of d) freq.set(a, (freq.get(a) ?? 0) + 1);
    for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++) { const k = pairKey(d[i], d[j]); co.set(k, (co.get(k) ?? 0) + 1); }
  }
  const n = decks.length, out = new Map<string, number>();
  for (const [k, c] of co) {
    const [a, b] = k.split('|');
    const pmi = Math.log((c * n) / (freq.get(a)! * freq.get(b)!));
    if (pmi > 0) out.set(k, Math.min(3, pmi) * (c / (c + 2)));
  }
  return out;
}
/** How well two different cards work together (0 when nothing says they do; up to about 3). */
export function synergy(a: string, b: string): number {
  if (a === b) return 0;
  SYN ??= learnSynergy();
  return SYN.get(pairKey(a, b)) ?? 0;
}
/** Weight of learned synergy per pair of cards in a deck. */
const SYN_WEIGHT = 0.45;

const TRIBES = ['Goblin', 'Undead', 'Fae', 'Siren', 'Goat', 'Blud', 'Vampire', 'Murk', 'Shadow', 'Dragon'];
const tribes = (c: CardDef) => TRIBES.filter((t) => c.name.includes(t));

/** Share of a deck that should be spells: enough to swing battles, not so many that there's nothing to play. */
const SPELL_SHARE = { min: 0.2, ideal: 0.3, max: 0.4 };

/** How much adding card `id` improves a set of already-chosen cards (higher is better). */
export function marginalValue(id: string, chosen: string[], deckSize = 20): number {
  const c = getCard(id);
  let v = rating(id) - 50;
  const defs = chosen.map(getCard);
  const spells = defs.filter((d) => d.type === 'spell');
  const creatures = defs.filter((d) => d.type === 'creature');
  if (c.type === 'spell') {
    // Spells want company: too many already is a waste, too few is a hole.
    const share = (spells.length + 1) / Math.max(chosen.length + 1, deckSize * 0.5);
    if (share > SPELL_SHARE.max) v -= 6 * (share - SPELL_SHARE.max) * 10;
    else if (share < SPELL_SHARE.ideal) v += 1.5;
    // Spells are paid for with Lingering Souls: expensive spells need creatures that leave big souls behind.
    const fuel = creatures.reduce((a, d) => a + (d.souls ?? 0), 0);
    const owed = spells.reduce((a, d) => a + (d.cost ?? 0), 0) + (c.cost ?? 0);
    if (owed > fuel * 1.5 + 6) v -= Math.min(6, (owed - fuel * 1.5 - 6) * 0.4);
    // Battle spells and cheap spells are flexible.
    if (c.battle) v += 1;
    if ((c.cost ?? 0) <= 2) v += 0.5;
    // Cost-cutters (Djinn, Fae) make every spell better.
    v += creatures.filter((d) => d.spellCostMod || d.spellDiscount || d.onAllyCast).length * 0.8;
  } else if (c.type === 'creature') {
    // Horde tribes stack: each tribe-mate already chosen makes this one better.
    if (c.kw?.horde) v += creatures.filter((d) => d.kw?.horde && tribes(d).some((t) => tribes(c).includes(t))).length * 1.2;
    // Soul Value fuels spells.
    const spellCost = spells.reduce((a, d) => a + (d.cost ?? 0), 0);
    v += Math.min(3, (c.souls ?? 0) * (0.3 + spellCost / 40));
    // Spell engines want spells.
    if (c.spellCostMod || c.spellDiscount || c.onAllyCast) v += spells.length * 0.6;
    // A deck needs creatures to win: keep at least ~60% of it creatures.
    if (creatures.length < chosen.length * 0.6) v += 2;
  }
  for (const x of chosen) v += synergy(id, x) * SYN_WEIGHT;
  return v;
}

/**
 * A whole deck's worth: each card's strength, every pair's synergy (learned and Horde tribes), spell engines with
 * spells to cheapen, and penalties for too few or too many spells and for spells the deck's souls can't pay for.
 * `prefer`: a bonus per copy for cards a bot is building around.
 */
export function deckScore(deck: string[], prefer?: Map<string, number>): number {
  const defs = deck.map(getCard);
  let v = 0;
  for (const [i, c] of defs.entries()) {
    v += rating(c.id) - 50 + (prefer?.get(c.id) ?? 0);
    for (let j = i + 1; j < defs.length; j++) {
      const d = defs[j];
      v += synergy(c.id, d.id) * SYN_WEIGHT;
      if (c.kw?.horde && d.kw?.horde && tribes(c).some((t) => tribes(d).includes(t))) v += 0.6;
    }
  }
  const spells = defs.filter((d) => d.type === 'spell'), creatures = defs.filter((d) => d.type === 'creature');
  const share = spells.length / Math.max(1, deck.length);
  if (share > SPELL_SHARE.max) v -= (share - SPELL_SHARE.max) * deck.length * 5;
  if (share < SPELL_SHARE.min) v -= (SPELL_SHARE.min - share) * deck.length * 3;
  const fuel = creatures.reduce((a, d) => a + (d.souls ?? 0), 0), owed = spells.reduce((a, d) => a + (d.cost ?? 0), 0);
  if (owed > fuel * 1.5 + 6) v -= Math.min(15, (owed - fuel * 1.5 - 6) * 0.5);
  const engines = creatures.filter((d) => d.spellCostMod || d.spellDiscount || d.onAllyCast).length;
  v += Math.min(engines, 4) * spells.length * 0.25;
  return v;
}

/**
 * Choose the best `size` cards from what a player owns: greedily, one card at a time, each time adding the biggest
 * improvement; then swap cards in and out while any swap raises the deck's score (deckScore), so a combo that only
 * pays off once both halves are in still gets built. `prefer`: see deckScore. `keep`: cards (owned) the deck must
 * hold, the rest built around them.
 */
export function buildDeck(owned: string[], size = 20, prefer?: Map<string, number>, keep: string[] = []): string[] {
  const left = [...owned];
  const deck: string[] = [];
  for (const id of keep) { const k = left.indexOf(id); if (k >= 0 && deck.length < size) { deck.push(id); left.splice(k, 1); } }
  const fixed = deck.length;
  while (deck.length < size && left.length) {
    let best = 0, bv = -Infinity;
    const seen = new Set<string>();
    left.forEach((id, i) => {
      if (seen.has(id)) return;
      seen.add(id);
      const v = marginalValue(id, deck, size) + (prefer?.get(id) ?? 0);
      if (v > bv) { bv = v; best = i; }
    });
    deck.push(left.splice(best, 1)[0]);
  }
  // Swaps: one card out, one card from the rest in, the best each time.
  let score = deckScore(deck, prefer);
  for (let guard = 0; guard < 60; guard++) {
    let bi = -1, bj = -1, bs = score;
    const outs = new Set<string>();
    for (const [i, x] of deck.entries()) {
      if (i < fixed || outs.has(x)) continue;
      outs.add(x);
      const ins = new Set<string>();
      for (const [j, y] of left.entries()) {
        if (y === x || ins.has(y)) continue;
        ins.add(y);
        deck[i] = y;
        const s = deckScore(deck, prefer);
        deck[i] = x;
        if (s > bs + 1e-9) { bs = s; bi = i; bj = j; }
      }
    }
    if (bi < 0) break;
    const out = deck[bi];
    deck[bi] = left[bj];
    left[bj] = out;
    score = bs;
  }
  return deck;
}
