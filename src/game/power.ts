// Measured card power and rarity, from 20,000 simulated bot matches (src/bench/card-power.test.ts, merged by
// scripts/merge-power.mjs). Power is the win rate (%) of decks holding the card, adjusted for how strong its region is
// (50 = average; the spread is about ±3). Rarity: the weakest 55% of cards are common, the next 30% uncommon, the
// strongest 15% rare. Binding costs and how often cards turn up in the wilds, shrines and packs follow from these.
import POWER from './card-power.json';
import { rating } from './ratings';

export type Rarity = 'common' | 'uncommon' | 'rare';
const P = POWER as Record<string, { power: number; rarity: Rarity }>;

/** Measured power (50 = average). */
export const power = (id: string): number => P[id]?.power ?? rating(id);
/**
 * Rarities set by hand after playtesting (the Hollowlands card list), over the measured ones. Legendaries are not a
 * rarity here: they are flagged on the card (CardDef.legendary) and kept out of packs and drafts altogether.
 */
const RARITY_OVERRIDE: Record<string, Rarity> = { Grief: 'rare', Loneliness: 'rare' };
/** Rarity from measured power, unless set by hand. */
export const rarityOf = (id: string): Rarity => RARITY_OVERRIDE[id] ?? P[id]?.rarity ?? 'common';
/** How often a card of each rarity is offered, relative to a common (shrines, packs, drafts). */
export const RARITY_WEIGHT: Record<Rarity, number> = { common: 3, uncommon: 2, rare: 1 };
