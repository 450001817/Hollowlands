import { describe, expect, it } from 'vitest';
import { getCard } from '../game/cards';
import { MERCHANTS, STOCK_SIZE, addCards, dissolveExcess, marketDay, merchantOf, priceOf, stockOf } from './market';

describe('the daily market', () => {
  it("rotates the regions daily, and each region's three merchants in turn: twelve days before anyone returns", () => {
    const d = marketDay(Date.UTC(2026, 11, 9));
    expect(new Set([0, 1, 2, 3].map((k) => merchantOf(d + k).region)).size).toBe(4);
    const cycle = Array.from({ length: 12 }, (_, k) => merchantOf(d + k));
    expect(new Set(cycle).size).toBe(12);
    expect(merchantOf(d + 12)).toBe(merchantOf(d));
    expect(merchantOf(d + 4).region).toBe(merchantOf(d).region);
    for (const list of Object.values(MERCHANTS)) expect(list).toHaveLength(3);
  });
  it('stocks 7 different cards from the merchant\'s region and the Acropolis, the same for everyone, new each day', () => {
    const d = marketDay();
    let acropolis = 0, legends = 0;
    for (let k = 0; k < 200; k++) {
      const s = stockOf(d + k), region = merchantOf(d + k).region;
      expect(s).toHaveLength(STOCK_SIZE);
      expect(new Set(s).size).toBe(STOCK_SIZE);
      for (const id of s) { expect([region, 'Basics']).toContain(getCard(id).region); if (getCard(id).region === 'Basics') acropolis++; if (getCard(id).legendary) legends++; }
    }
    expect(stockOf(d)).toEqual(stockOf(d));
    expect(stockOf(d)).not.toEqual(stockOf(d + 4));
    expect(acropolis).toBeGreaterThan(0);
    expect(acropolis / (200 * STOCK_SIZE)).toBeLessThan(0.35); // mostly the merchant's own region
    expect(legends).toBeGreaterThan(0);
  });
  it('prices by rarity and dissolves copies beyond a playset into half their price', () => {
    expect(priceOf('OubolithSoulReaper')).toBe(500);
    const col: Record<string, number> = { OubolithSoulReaper: 1 };
    const r = addCards(col, ['OubolithSoulReaper', 'Drake', 'Drake']);
    expect(r.gained).toBe(250);
    expect(r.dissolved).toEqual([0]);
    expect(r.fresh).toEqual([1]);
    expect(col).toEqual({ OubolithSoulReaper: 1, Drake: 2 });
    const old: Record<string, number> = { Drake: 5 };
    expect(dissolveExcess(old)).toBe(2 * Math.floor(priceOf('Drake') / 2));
    expect(old.Drake).toBe(3);
  });
});
