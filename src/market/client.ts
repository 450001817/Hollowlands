// Shopping at the market from the browser: signed in, the server makes every sale (and keeps the Pure Soul); signed
// out, this browser keeps its own Pure Soul and collection, as it does for prize packs.
import { useEffect, useState } from 'react';
import { currentAccount, onAccountChange, setAccount } from '../storage';
import type { AccountView } from '../net/protocol';
import { type OpenedPack, type PackSet, addToCollection, loadCollection, localPureSoul, openPrizePack, setLocalPureSoul } from '../campaign/campaign';
import { Rng } from '../campaign/rng';
import { type MarketRecord, PACK_PRICE, boughtToday, cannotBuy, marketDay, packSetsOf, priceOf, stockOf } from './market';

const RECORD_KEY = 'hollowlands.market.v1';
const localRecord = (): MarketRecord | undefined => { try { return JSON.parse(localStorage.getItem(RECORD_KEY) ?? 'null') ?? undefined; } catch { return undefined; } };
const changed = new Set<() => void>();
const emit = () => changed.forEach((f) => f());

/** Pure Soul to spend: the account's, or this browser's. */
export const pureSoul = () => { const a = currentAccount(); return a ? a.pureSoul ?? 0 : localPureSoul(); };
/** The stock slots already bought today. */
export function boughtSlots(day = marketDay()): number[] {
  const a = currentAccount();
  return a ? boughtToday(a.market, day) : boughtToday(localRecord(), day);
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error ?? `The server said ${r.status}.`);
  return j as T;
}

/** Buy the card in this stock slot. Returns its id. */
export async function buyCard(day: number, slot: number): Promise<string> {
  if (currentAccount()) {
    const r = await post<{ me: AccountView; card: string }>('api/market/buy', { day, slot });
    setAccount(r.me);
    return r.card;
  }
  if (day !== marketDay()) throw new Error('The merchant has packed up for the day. Here is the new stall.');
  const why = cannotBuy({ day, slot, pureSoul: localPureSoul(), collection: loadCollection(), record: localRecord() });
  if (why) throw new Error(why);
  const id = stockOf(day)[slot];
  setLocalPureSoul(localPureSoul() - priceOf(id));
  localStorage.setItem(RECORD_KEY, JSON.stringify({ day, bought: [...boughtSlots(day), slot] }));
  addToCollection([id]);
  emit();
  return id;
}

/** Buy and open a pack. */
export async function buyPack(day: number, set: PackSet): Promise<OpenedPack> {
  if (currentAccount()) {
    const r = await post<{ me: AccountView; pack: OpenedPack }>('api/market/pack', { day, set });
    setAccount(r.me);
    return r.pack;
  }
  if (day !== marketDay()) throw new Error('The merchant has packed up for the day. Here is the new stall.');
  if (!packSetsOf(day).includes(set)) throw new Error('That pack is not for sale today.');
  if (localPureSoul() < PACK_PRICE) throw new Error('You do not have enough Pure Soul.');
  setLocalPureSoul(localPureSoul() - PACK_PRICE);
  const pack = openPrizePack(set, new Rng(Math.floor(Math.random() * 2 ** 31)));
  const r = addToCollection(pack.cards);
  Object.assign(pack, { fresh: r.fresh, dissolved: r.dissolved, pureSoul: r.gained });
  emit();
  return pack;
}

/** Redraw on any change to the wallet, the collection or the day. */
export function useMarket() {
  const [, setV] = useState(0);
  useEffect(() => {
    const f = () => setV((v) => v + 1);
    changed.add(f);
    const off = onAccountChange(f);
    // The stall changes at midnight UTC.
    const t = setInterval(f, 30e3);
    return () => { changed.delete(f); off(); clearInterval(t); };
  }, []);
  return marketDay();
}
