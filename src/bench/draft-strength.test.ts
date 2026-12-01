// Draft + deckbuilding benchmark: at each simulated draft table, half the seats draft and build with the new logic
// (deckcraft.ts) and half with the old one (best stats first). Their decks then play each other, piloted by the same
// bot, so only the deck quality differs.  Run with:  BENCH=1 npx vitest run src/bench/draft   (scripts/out/bench.txt)
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { Campaign, DECK_SIZE, DRAFT_TOTAL, PACKS, draftValue } from '../campaign/campaign';
import { BotAgent, runBotTurn } from '../game/bot';
import { getCard } from '../game/cards';
import { buildDeck, marginalValue } from '../game/deckcraft';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

const worth = (id: string) => draftValue(getCard(id));
/** The old deckbuilder: strongest-looking cards, six of them spells. */
function oldBuild(owned: string[]) {
  const sorted = [...owned].sort((a, b) => worth(b) - worth(a));
  const spells = sorted.filter((id) => getCard(id).type === 'spell').slice(0, 6);
  const rest = sorted.filter((id) => getCard(id).type !== 'spell').slice(0, DECK_SIZE - spells.length);
  const out = [...rest, ...spells];
  for (const id of sorted) { if (out.length >= DECK_SIZE) break; if (out.filter((x) => x === id).length < owned.filter((x) => x === id).length) out.push(id); }
  return out.slice(0, DECK_SIZE);
}

async function play(a: string[], b: string[], seed: number): Promise<PlayerId | 'draw'> {
  const g = Game.create({ decks: [a, b], names: ['A', 'B'], seed, first: (seed & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
  await g.startAction();
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, 1);
  return g.s.winner ?? 'draw';
}

describe.skipIf(!process.env.BENCH)('draft strength', () => {
  it('new drafting + deckbuilding vs old', async () => {
    let newWins = 0, oldWins = 0, draws = 0;
    for (let table = 0; table < +(process.env.TABLES ?? 12); table++) {
      const c = Campaign.create({ players: 6, seed: 500 + table });
      const seats = 6;
      const isNew = (seat: number) => seat % 2 === 0;
      const picks: string[][] = Array.from({ length: seats }, () => []);
      for (let round = 0; round < PACKS; round++) {
        let packs = Array.from({ length: seats }, () => c.makePack());
        while (packs[0].length) {
          packs.forEach((pack, seat) => {
            let best = 0, bv = -Infinity;
            pack.forEach((id, i) => {
              const v = isNew(seat) ? marginalValue(id, picks[seat], DRAFT_TOTAL) + c.rng.next() * 0.8 : worth(id) + c.rng.next() * 1.5;
              if (v > bv) { bv = v; best = i; }
            });
            picks[seat].push(pack.splice(best, 1)[0]);
          });
          const dir = round % 2 === 0 ? 1 : -1;
          packs = packs.map((_, seat) => packs[(seat - dir + seats) % seats]);
        }
      }
      const decks = picks.map((p, seat) => (isNew(seat) ? buildDeck(p, DECK_SIZE) : oldBuild(p)));
      for (let a = 0; a < seats; a += 2) for (let b = 1; b < seats; b += 2) {
        for (const swap of [false, true]) {
          const w = await play(swap ? decks[b] : decks[a], swap ? decks[a] : decks[b], table * 100 + a * 10 + b + (swap ? 1 : 0));
          if (w === 'draw') draws++;
          else if ((w === 0) !== swap) newWins++;
          else oldWins++;
        }
      }
    }
    fs.appendFileSync('scripts/out/bench.txt', `${new Date().toISOString()}  DRAFT+BUILD: new ${newWins}, old ${oldWins}, draws ${draws} → new ${(100 * newWins / Math.max(1, newWins + oldWins)).toFixed(1)}%\n`);
    expect(newWins + oldWins).toBeGreaterThan(0);
  }, 3_600_000);
});
