// Brews the strongest deck around a theme: hill climbing over the card pool, scored by win rate against the challenge
// bots (bot against bot, neutral ground). The theme is a name fragment (CORE=Goblin) the deck must keep at least
// MIN_CORE cards of. Skipped normally; run with:
//   BREW=1 CORE=Goblin MIN_CORE=10 SEED=1 ITERS=150 GAMES=8 npx vitest run src/bench/brew-search
// Writes scripts/out/brew-<CORE>-<SEED>.json. VERIFY=path.json plays a { name: cards[] } map instead, GAMES per opponent.
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CARDS, isConstructedLegal } from '../game/cards';
import { CHALLENGE_DECKS, MAX_COPIES } from '../game/decks';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

/** Win rate (draws half) of `deck` against each challenge bot, `n` games each, alternating who goes first. */
async function versus(deck: string[], n: number, seed: number) {
  const per: number[] = [];
  for (const [o, opp] of CHALLENGE_DECKS.entries()) {
    let w = 0;
    for (let k = 0; k < n; k++) {
      const g = Game.create({ decks: [deck, opp.cards], names: ['A', 'B'], seed: seed + k * 101 + o * 7, first: (k & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
      await g.startAction();
      for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, 1);
      w += g.s.winner === 0 ? 1 : g.s.winner === null || g.s.winner === 'draw' ? 0.5 : 0;
    }
    per.push(w / n);
  }
  return { avg: per.reduce((a, b) => a + b, 0) / per.length, per };
}

describe.skipIf(!process.env.BREW)('brew search', () => {
  it('climbs towards the strongest themed deck', async () => {
    const n = +(process.env.GAMES ?? 8);
    if (process.env.VERIFY) {
      const decks: Record<string, string[]> = JSON.parse(fs.readFileSync(process.env.VERIFY, 'utf8'));
      const lines: string[] = [];
      for (const [name, deck] of Object.entries(decks)) {
        const r = await versus(deck, n, 5_000_000 + +(process.env.SEED ?? 0) * 1000);
        lines.push(`${name.padEnd(28)} avg ${Math.round(r.avg * 100)}%   ${CHALLENGE_DECKS.map((d, i) => `${d.name.split(' ')[0]} ${Math.round(r.per[i] * 100)}`).join('  ')}`);
      }
      fs.writeFileSync(`scripts/out/brew-verify-${process.env.SEED ?? 0}.txt`, lines.join('\n') + '\n');
      return;
    }
    const core = process.env.CORE ?? 'Goblin', minCore = +(process.env.MIN_CORE ?? 10);
    const seed = +(process.env.SEED ?? 1), iters = +(process.env.ITERS ?? 150);
    const r = rng(seed * 7907);
    const pool = CARDS.filter(isConstructedLegal).map((c) => c.id);
    const coreIds = CARDS.filter((c) => isConstructedLegal(c) && c.name.includes(core)).map((c) => c.id);
    const pick = (a: string[]) => a[Math.floor(r() * a.length)];
    const count = (d: string[], id: string) => d.filter((x) => x === id).length;
    const nCore = (d: string[]) => d.filter((id) => coreIds.includes(id)).length;
    let deck: string[] = [];
    while (deck.length < 20) { const id = deck.length < minCore + 2 ? pick(coreIds) : pick(pool); if (count(deck, id) < MAX_COPIES) deck.push(id); }
    let cur = await versus(deck, n, seed * 1000);
    for (let it = 0; it < iters; it++) {
      const next = [...deck];
      for (let k = 0, swaps = 1 + Math.floor(r() * 2); k < swaps; k++) {
        next.splice(Math.floor(r() * next.length), 1);
        let id = r() < 0.35 ? pick(next) : r() < 0.5 ? pick(coreIds) : pick(pool);
        for (let guard = 0; count(next, id) >= MAX_COPIES && guard < 50; guard++) id = pick(pool);
        next.push(id);
      }
      if (nCore(next) < minCore) continue;
      // The same games for both lists (seeded alike), so they're compared on equal draws; reseeded now and then so the
      // climb doesn't overfit one set of shuffles.
      const s = seed * 1000 + Math.floor(it / 40);
      const a = it % 40 === 0 ? await versus(deck, n, s) : cur;
      const b = await versus(next, n, s);
      cur = a;
      if (b.avg >= cur.avg) { deck = next; cur = b; }
    }
    const counts: Record<string, number> = {};
    for (const id of deck) counts[id] = (counts[id] ?? 0) + 1;
    fs.mkdirSync('scripts/out', { recursive: true });
    fs.writeFileSync(`scripts/out/brew-${core}-${seed}.json`, JSON.stringify({ seed, avg: Math.round(cur.avg * 100), per: cur.per.map((x) => Math.round(x * 100)), deck: counts, cards: deck }, null, 1));
  }, 7_200_000);
});
