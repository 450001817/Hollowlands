// Card strength ratings, measured by simulation (src/bench/card-ratings.test.ts): the win rate (%) of random decks
// that contained the card. ~50 is average. Used by the bots to draft and build decks, and to fill creature decks.
import RATINGS from './card-ratings.json';
import { getCard } from './cards';

const R = RATINGS as Record<string, number>;

/** Measured strength of a card, roughly 40–60 (50 = average). */
export function rating(id: string): number {
  const r = R[id];
  if (r !== undefined) return r;
  // Not measured (e.g. a new card): estimate from its stats.
  const d = getCard(id);
  return d.type === 'spell' ? 50 : 46 + (d.power ?? 0) * 1.2 + (d.souls ?? 0) * 0.5;
}
