// The Acropolis market: husk merchants who sell cards for Pure Soul, the account's currency.
//
// One merchant keeps the stall each day (UTC), in turn: the Bloodflats, the Dark Forest, the Frozen Peaks, the Vast.
// Each day's stock is 7 different cards, weighted by rarity, mostly from the merchant's own region with now and then a
// card of the Acropolis mixed in. The stock is worked out from the day alone, so the browser and the server always
// agree on it; the server decides what a purchase costs and what is in a pack.
//
// Pure Soul is earned from cards beyond a full playset: a card added to a collection that already holds 3 (or a
// Legendary's 1) dissolves into half its price in Pure Soul instead.
import { CARDS, getCard, isConstructedLegal } from '../game/cards';
import { copyLimit } from '../game/decks';
import { type Rarity, rarityOf } from '../game/power';
import type { CardDef } from '../game/types';
import type { WildRegion } from '../campaign/regions';
import type { PackSet } from '../campaign/campaign';
import { Rng } from '../campaign/rng';

export type MarketRarity = Rarity | 'legend';
/** What a card costs at market, by rarity. */
export const PS_PRICE: Record<MarketRarity, number> = { common: 10, uncommon: 50, rare: 100, legend: 500 };
export const RARITY_NAME: Record<MarketRarity, string> = { common: 'Common', uncommon: 'Uncommon', rare: 'Rare', legend: 'Legendary' };
/** A prize pack (3 cards) of the merchant's region or of the Acropolis. */
export const PACK_PRICE = 75;
export const STOCK_SIZE = 7;

export const marketRarity = (id: string): MarketRarity => (getCard(id).legendary ? 'legend' : rarityOf(id));
export const priceOf = (id: string) => PS_PRICE[marketRarity(id)];
/** Pure Soul for a copy beyond a full playset: half the card's price. */
export const dissolveValue = (id: string) => Math.floor(priceOf(id) / 2);

export interface Merchant {
  region: WildRegion;
  /** The husk who keeps the stall (its sprite in public/sprites). */
  sprite: string;
  name: string;
  title: string;
  greeting: string;
}
/** In the order they keep the stall. */
export const MERCHANTS: Merchant[] = [
  { region: 'Bloodflats', sprite: 'UndeadNecromancer', name: 'Morrow', title: 'the Bone-Broker',
    greeting: 'Everything here was somebody once. Now it is merchandise. Pay in soul, Mage; coin rots.' },
  { region: 'DarkForest', sprite: 'HagoftheMurk', name: 'Mother Murk', title: 'Hag of the Hollow Stump',
    greeting: 'Come closer, dearie. Mind the roots. Every card in my basket was dug up fresh this morning.' },
  { region: 'Peaks', sprite: 'GoatRitualist', name: 'Hoarhorn', title: 'Keeper of the Cairn',
    greeting: 'The mountain gives, the mountain takes. Today it gives, for a price. Choose before the snow buries it.' },
  { region: 'Vast', sprite: 'RegalSiren', name: 'Queen Selvanne', title: 'of the Drowned Court',
    greeting: 'The tide brought me treasures from the deep. Listen closely… they are singing your name.' },
];

const DAY_MS = 86400e3;
/** The market day (days since 1970, UTC): the stock changes at midnight UTC. */
export const marketDay = (now = Date.now()) => Math.floor(now / DAY_MS);
export const nextRotation = (now = Date.now()) => (marketDay(now) + 1) * DAY_MS;
export const merchantOf = (day: number): Merchant => MERCHANTS[((day % MERCHANTS.length) + MERCHANTS.length) % MERCHANTS.length];
/** The packs sold on a day: the merchant's own region's, and the Acropolis's. */
export const packSetsOf = (day: number): PackSet[] => [merchantOf(day).region, 'Basics'];

/** How often a card is stocked, by rarity (relative to a common). */
const STOCK_WEIGHT: Record<MarketRarity, number> = { common: 6, uncommon: 3, rare: 1.5, legend: 0.4 };
/** A card of the Acropolis is stocked this often, relative to one of the merchant's own region. */
export const ACROPOLIS_SHARE = 0.25;
export const stockWeight = (c: CardDef, region: WildRegion) =>
  STOCK_WEIGHT[marketRarity(c.id)] * (c.region === region ? 1 : c.region === 'Basics' ? ACROPOLIS_SHARE : 0);

/** The day's 7 cards (all different), the same for every player. */
export function stockOf(day: number): string[] {
  const { region } = merchantOf(day);
  const rng = new Rng(Math.imul(day ^ 0x5bd1e995, 0x27d4eb2d) ^ 0x9e3779b9);
  let pool = CARDS.filter((c) => isConstructedLegal(c) && stockWeight(c, region) > 0);
  const out: string[] = [];
  while (out.length < STOCK_SIZE && pool.length) {
    const c = rng.weighted(pool, pool.map((x) => stockWeight(x, region)));
    out.push(c.id);
    pool = pool.filter((x) => x !== c);
  }
  return out;
}

const KNOWN = new Set(CARDS.map((c) => c.id));
/** What adding cards to a collection did: Pure Soul from dissolved copies, and which cards were new or dissolved. */
export interface Added { gained: number; fresh: number[]; dissolved: number[] }
/**
 * Add cards to a collection (changed in place). A copy beyond the card's limit (3, or 1 for a Legendary) isn't kept:
 * it dissolves into half its price in Pure Soul.
 */
export function addCards(collection: Record<string, number>, cards: readonly string[]): Added {
  const before = { ...collection };
  const out: Added = { gained: 0, fresh: [], dissolved: [] };
  cards.forEach((id, k) => {
    if (!KNOWN.has(id)) return;
    if ((before[id] ?? 0) === 0 && cards.indexOf(id) === k) out.fresh.push(k);
    if ((collection[id] ?? 0) >= copyLimit(getCard(id))) { out.gained += dissolveValue(id); out.dissolved.push(k); return; }
    collection[id] = (collection[id] ?? 0) + 1;
  });
  return out;
}
/** Copies already held beyond each card's limit dissolve into Pure Soul (collections from before the market). */
export function dissolveExcess(collection: Record<string, number>): number {
  let gained = 0;
  for (const [id, n] of Object.entries(collection)) {
    if (!KNOWN.has(id)) continue;
    const extra = n - copyLimit(getCard(id));
    if (extra > 0) { gained += extra * dissolveValue(id); collection[id] = n - extra; }
  }
  return gained;
}

/** What an account has bought from today's stall: the market day and the stock slots sold to it. */
export interface MarketRecord { day: number; bought: number[] }
export const boughtToday = (r: MarketRecord | undefined, day: number) => (r && r.day === day ? r.bought : []);

/** Why a card can't be bought now, or null if it can. */
export function cannotBuy(o: { day: number; slot: number; pureSoul: number; collection: Record<string, number>; record?: MarketRecord }): string | null {
  const stock = stockOf(o.day);
  const id = stock[o.slot];
  if (!id) return 'That card is not for sale.';
  if (boughtToday(o.record, o.day).includes(o.slot)) return 'You have already bought that card today.';
  if ((o.collection[id] ?? 0) >= copyLimit(getCard(id))) return `You already own every copy of ${getCard(id).name} you can use.`;
  if (o.pureSoul < priceOf(id)) return 'You do not have enough Pure Soul.';
  return null;
}
