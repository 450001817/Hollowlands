// Bot strength benchmark: the current bot against the frozen pre-rework bot (bot-legacy.ts).
// Skipped in normal test runs. Run with:  BENCH=1 npx vitest run src/bench   (results in scripts/out/bench.txt)
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CARDS } from '../game/cards';
import { PRESET_DECKS } from '../game/decks';
import { Game } from '../game/engine';
import type { Agent, PlayerId } from '../game/types';
import * as legacy from './bot-legacy';

type Side = { agent: () => Agent; turn: (g: Game, p: PlayerId) => Promise<void> };
if (process.env.K) (await import('../game/bot')).setReplyPlans(+process.env.K);
const DEPTH = (+(process.env.DEPTH ?? 2) === 1 ? 1 : 2) as 1 | 2;
const NEW: Side = { agent: () => new BotAgent(), turn: (g, p) => runBotTurn(g, p, 0, DEPTH) };
const OLD: Side = { agent: () => new legacy.BotAgent(), turn: (g, p) => legacy.runBotTurn(g, p) };

export async function playMatch(decks: [string[], string[]], sides: [Side, Side], seed: number, first: PlayerId, recycle?: [boolean, boolean]) {
  const g = Game.create({ decks, names: ['A', 'B'], seed, first, recycle }, [sides[0].agent(), sides[1].agent()]);
  await g.startAction();
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) await sides[g.s.active].turn(g, g.s.active);
  return { winner: g.s.winner, turns: g.s.turn };
}

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const pool = CARDS.filter((c) => c.type !== 'starter').map((c) => c.id);
function randomDeck(r: () => number) { return Array.from({ length: 20 }, () => pool[Math.floor(r() * pool.length)]); }

describe.skipIf(!process.env.BENCH)('bot strength', () => {
  it('new bot vs legacy bot', async () => {
    const r = rng(77);
    const pairs: [string[], string[]][] = [];
    for (const a of PRESET_DECKS) for (const b of PRESET_DECKS) pairs.push([a.cards, b.cards]);
    for (let k = 0; k < +(process.env.RANDOM_DECKS ?? 20); k++) pairs.push([randomDeck(r), randomDeck(r)]);
    let newWins = 0, oldWins = 0, draws = 0, turns = 0, n = 0;
    const t0 = Date.now();
    for (const [i, [da, db]] of pairs.entries()) {
      // Each pairing twice with the new bot in each seat, and each side going first once.
      for (const swap of [false, true]) {
        const sides: [Side, Side] = swap ? [OLD, NEW] : [NEW, OLD];
        const res = await playMatch([da, db], sides, 1000 + i * 2 + (swap ? 1 : 0), (i % 2) as PlayerId);
        n++; turns += res.turns;
        if (res.winner === 'draw' || res.winner === null) draws++;
        else if ((res.winner === 0) !== swap) newWins++;
        else oldWins++;
      }
    }
    const line = `${new Date().toISOString()}  games ${n}: new ${newWins}, legacy ${oldWins}, draws ${draws} → new wins ${(100 * newWins / Math.max(1, newWins + oldWins)).toFixed(1)}% of decided · avg ${(turns / n).toFixed(1)} turns · ${((Date.now() - t0) / n).toFixed(0)} ms/game\n`;
    fs.appendFileSync('scripts/out/bench.txt', line);
    expect(n).toBeGreaterThan(0);
  }, 3_600_000);
});
