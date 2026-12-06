// Hunts for fast-win decks: hill climbing over the whole card pool, scored by how often the goldfish solver (combo.ts)
// wins by our turn 2 or 3. Each run starts from its own seed (a random deck, or one region's cards) so several
// processes explore different corners. Skipped normally; run with:
//   COMBO_SEARCH=1 SEED=1 ITERS=150 SHUFFLES=16 npx vitest run src/bench/combo-search
// Writes scripts/out/combo-search-<SEED>.json: the best deck and its turn-by-turn win rates.
import fs from 'fs';
import { describe, it } from 'vitest';
import { CARDS, isConstructedLegal } from '../game/cards';
import { MAX_COPIES } from '../game/decks';
import type { PlayerId } from '../game/types';
import { goldfish } from './combo';

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

describe.skipIf(!process.env.COMBO_SEARCH)('combo search', () => {
  it('climbs towards the fastest goldfish', async () => {
    const seed = +(process.env.SEED ?? 1), iters = +(process.env.ITERS ?? 150), N = +(process.env.SHUFFLES ?? 16);
    const r = rng(seed * 104729);
    const pool = CARDS.filter(isConstructedLegal).map((c) => c.id);
    const regions = ['Basics', 'Bloodflats', 'DarkForest', 'Peaks', 'Vast'];
    const theme = seed % 6 === 0 ? null : regions[seed % 6 - 1];
    const startPool = theme ? CARDS.filter((c) => isConstructedLegal(c) && (c.region === theme || c.region === 'Basics')).map((c) => c.id) : pool;
    const pick = (a: string[]) => a[Math.floor(r() * a.length)];
    const count = (d: string[], id: string) => d.filter((x) => x === id).length;
    let deck: string[] = [];
    while (deck.length < 20) { const id = pick(startPool); if (count(deck, id) < MAX_COPIES) deck.push(id); }

    /** Score: turn-2 wins count most; the same shuffles every time, so decks are compared on equal draws. */
    const score = async (d: string[]) => {
      const by = [0, 0, 0, 0];
      for (let k = 0; k < N; k++) { const w = await goldfish(d, 31337 + k * 17, (k & 1) as PlayerId, 3, 2000); by[w ?? 0]++; }
      return { s: by[1] * 4 + by[2] * 3 + by[3] * 1, by };
    };
    let cur = await score(deck);
    for (let it = 0; it < iters; it++) {
      const next = [...deck];
      const swaps = 1 + Math.floor(r() * 3);
      for (let k = 0; k < swaps; k++) {
        next.splice(Math.floor(r() * next.length), 1);
        // Half the time add another copy of a card already in the deck (combos want copies), else anything.
        let id = r() < 0.5 ? pick(next) : pick(pool);
        for (let guard = 0; count(next, id) >= MAX_COPIES && guard < 50; guard++) id = pick(pool);
        next.push(id);
      }
      const sc = await score(next);
      if (sc.s >= cur.s) { deck = next; cur = sc; }
    }
    const counts: Record<string, number> = {};
    for (const id of deck) counts[id] = (counts[id] ?? 0) + 1;
    const rate = (t: number) => Math.round((cur.by.slice(1, t + 1).reduce((a, b) => a + b, 0) / N) * 100);
    fs.mkdirSync('scripts/out', { recursive: true });
    fs.writeFileSync(`scripts/out/combo-search-${seed}.json`, JSON.stringify({ seed, theme, t1: rate(1), t2: rate(2), t3: rate(3), deck: counts, cards: deck }, null, 1));
  }, 7_200_000);
});
