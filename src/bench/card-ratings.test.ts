// Measures how strong each card is by simulation: thousands of bot-vs-bot games with random 20-card decks, recording
// the win rate of decks that contained each card (weighted by copies). Writes src/game/card-ratings.json, which the
// bots use to draft and build decks.  Skipped normally; run with:  RATE=1 GAMES=4000 npx vitest run src/bench/card-ratings
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CARDS } from '../game/cards';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

describe.skipIf(!process.env.RATE)('card ratings', () => {
  it('rates every card by simulation', async () => {
    const pool = CARDS.filter((c) => c.type !== 'starter').map((c) => c.id);
    const r = rng(4242);
    const deck = () => Array.from({ length: 20 }, () => pool[Math.floor(r() * pool.length)]);
    const stat = new Map<string, { w: number; n: number }>();
    const N = +(process.env.GAMES ?? 4000);
    for (let k = 0; k < N; k++) {
      const decks: [string[], string[]] = [deck(), deck()];
      const g = Game.create({ decks, names: ['A', 'B'], seed: 9000 + k, first: (k & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
      await g.startAction();
      for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, 1);
      if (g.s.winner !== 0 && g.s.winner !== 1) continue;
      decks.forEach((d, side) => {
        for (const id of d) {
          const s = stat.get(id) ?? { w: 0, n: 0 };
          s.n++; if (g.s.winner === side) s.w++;
          stat.set(id, s);
        }
      });
    }
    // Shrink toward 50% for cards seen rarely, then store as a percentage.
    const ratings: Record<string, number> = {};
    for (const id of pool) {
      const s = stat.get(id) ?? { w: 0, n: 0 };
      ratings[id] = +(((s.w + 20 * 0.5) / (s.n + 20)) * 100).toFixed(1);
    }
    fs.writeFileSync('src/game/card-ratings.json', JSON.stringify(ratings, null, 1) + '\n');
    expect(Object.keys(ratings).length).toBe(pool.length);
  }, 3_600_000);
});
