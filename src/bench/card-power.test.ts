// Measures card power by simulation: bot-vs-bot games, half with fully random decks and half with region-focused
// decks (14 cards from one region + 6 from the Acropolis), so region and tribe synergies count too. For each card it
// records games played, games won by the deck holding it (weighted by copies), and the same split by deck kind.
// Writes scripts/out/power/<SEED>.json; merge with scripts/merge-power.mjs. Skipped normally; run with:
//   POWER=1 GAMES=1500 SEED=1 npx vitest run src/bench/card-power
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CARDS } from '../game/cards';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

describe.skipIf(!process.env.POWER)('card power', () => {
  it('plays simulated matches and records each card\'s results', async () => {
    const seed = +(process.env.SEED ?? 1);
    const r = rng(seed * 7919);
    const pool = CARDS.filter((c) => c.type !== 'starter');
    const ids = pool.map((c) => c.id);
    const regions = ['Bloodflats', 'DarkForest', 'Peaks', 'Vast'];
    const basics = pool.filter((c) => c.region === 'Basics').map((c) => c.id);
    const pick = (a: string[]) => a[Math.floor(r() * a.length)];
    /** A deck with at most 3 copies of anything. */
    const build = (draw: () => string) => {
      const out: string[] = [];
      for (let guard = 0; out.length < 20 && guard < 500; guard++) { const id = draw(); if (out.filter((x) => x === id).length < 3) out.push(id); }
      return out;
    };
    const randomDeck = () => build(() => pick(ids));
    const regionDeck = () => {
      const reg = pick(regions);
      const own = pool.filter((c) => c.region === reg).map((c) => c.id);
      let k = 0;
      return build(() => (k++ < 14 ? pick(own) : pick(basics)));
    };
    type S = { n: number; w: number; nr: number; wr: number; nf: number; wf: number };
    const stat: Record<string, S> = {};
    const N = +(process.env.GAMES ?? 1500);
    let draws = 0;
    for (let k = 0; k < N; k++) {
      const focused = (k & 2) === 2;
      const decks: [string[], string[]] = focused ? [regionDeck(), regionDeck()] : [randomDeck(), randomDeck()];
      const g = Game.create({ decks, names: ['A', 'B'], seed: seed * 100000 + k, first: (k & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
      await g.startAction();
      for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, 1);
      if (g.s.winner !== 0 && g.s.winner !== 1) { draws++; continue; }
      decks.forEach((d, side) => {
        const won = g.s.winner === side ? 1 : 0;
        for (const id of d) {
          const s = (stat[id] ??= { n: 0, w: 0, nr: 0, wr: 0, nf: 0, wf: 0 });
          s.n++; s.w += won;
          if (focused) { s.nf++; s.wf += won; } else { s.nr++; s.wr += won; }
        }
      });
    }
    fs.mkdirSync('scripts/out/power', { recursive: true });
    fs.writeFileSync(`scripts/out/power/${seed}.json`, JSON.stringify({ games: N, draws, stat }, null, 1));
    expect(Object.keys(stat).length).toBeGreaterThan(100);
  }, 7_200_000);
});
