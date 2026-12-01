// How the bots judge cards while drafting and building decks: measured card strength (ratings.ts) plus synergy with
// the cards already chosen — Horde tribes, a sensible number of spells, and enough Soul Value to pay for them.
import { getCard } from './cards';
import { Game } from './engine';
import { rating } from './ratings';
import type { CardDef } from './types';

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
  return v;
}

/** Choose the best `size` cards from what a player owns, one card at a time, each time adding the biggest improvement. */
/** How much a card that helps reach attunement (8 cards from one region) is worth, in rating points, until it's reached. */
const ATTUNE_BONUS = 3;
export function buildDeck(owned: string[], size = 20): string[] {
  const left = [...owned];
  const deck: string[] = [];
  // Aim for attunement with the region the collection is deepest in, if it can reach it.
  const count = (ids: string[], r: string) => ids.filter((id) => getCard(id).region === r).length;
  const regions = ['Bloodflats', 'DarkForest', 'Peaks', 'Vast'];
  const target = regions.map((r) => [r, count(owned, r)] as const).sort((x, y) => y[1] - x[1]).find(([, n]) => n >= Game.ATTUNE_AT)?.[0];
  while (deck.length < size && left.length) {
    let best = 0, bv = -Infinity;
    const seen = new Set<string>();
    const short = target ? count(deck, target) < Game.ATTUNE_AT : false;
    left.forEach((id, i) => {
      if (seen.has(id)) return;
      seen.add(id);
      const v = marginalValue(id, deck, size) + (short && getCard(id).region === target ? ATTUNE_BONUS : 0);
      if (v > bv) { bv = v; best = i; }
    });
    deck.push(left.splice(best, 1)[0]);
  }
  return deck;
}
