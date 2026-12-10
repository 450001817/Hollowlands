// How good are the player bots' decks by round 3? Plays whole games (every seat by the bots' logic) with the current
// campaign and with the one before the deck-building rework (old-campaign.ts), then:
//  * strength: each new round-3 bot deck against each old one from the same seed (depth-2 bots, both seats);
//  * variety: how much the bots' decks overlap within a game, and the share of Acropolis (Basics) cards.
//   BUILDER=1 SHARD=0/8 SEEDS=2 TAG=x npx vitest run src/bench/bot-builder   (then BUILDER=1 MERGE=1 TAG=x)
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { Game } from '../game/engine';
import { getCard } from '../game/cards';
import type { PlayerId } from '../game/types';
import * as NEW from '../campaign/campaign';
import * as OLD from './old-campaign';
import { getTheme } from '../campaign/botplan';

type Mod = typeof NEW | typeof OLD;
const PLAYERS = 6, ROUNDS = 3;

/** Regional cards the bots owned at the end (to tell what they had from what they chose). */
const ownedRegional: number[] = [], complete: number[] = [];
/** Play a game to the deck building before round `ROUNDS`'s duels; the bots' decks then (seat 0 is played as a bot too). */
async function decksAt(M: Mod, seed: number): Promise<string[][]> {
  const c = M.Campaign.create({ players: PLAYERS, seed }) as NEW.Campaign;
  while (c.s.phase === 'draft') c.draftPick(0);
  c.setBuild(0, M.autoBuild(c.human.deck)); c.finishBuild(0);
  for (let round = 1; round <= ROUNDS; round++) {
    if (c.s.phase !== 'region') break;
    await c.botRun(0);
    c.recall(0);
    await c.runBots();
    if (round === ROUNDS) {
      if (M === NEW) for (const p of c.s.players) if (!p.human) {
        ownedRegional.push(p.deck.filter((x) => getCard(x).region !== 'Basics').length);
        const t = getTheme(p.theme);
        if (t) complete.push([...t.copies].reduce((n, [id, k]) => n + Math.min(k, p.deck.filter((x) => x === id).length), 0));
      }
      return c.s.players.filter((p) => !p.human).map((p) => [...c.deckFor(p.seat)]);
    }
    c.setBuild(0, M.autoBuild(c.human.deck)); c.finishBuild(0);
    for (const d of c.s.duels) if (d.human && d.winner === null && d.b !== null) d.winner = await c.simulateDuel(d.a, d.b);
    await c.simulateDuels(c.s.duels);
    c.finishDuels();
  }
  return c.s.players.filter((p) => !p.human).map((p) => [...c.deckFor(p.seat)]);
}

async function play(a: string[], b: string[], seed: number): Promise<number> {
  const g = Game.create({ decks: [a, b], names: ['A', 'B'], seed, first: (seed & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
  await g.startAction();
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, 2);
  return g.s.winner === 0 ? 1 : g.s.winner === 1 ? 0 : 0.5;
}

const jaccard = (a: string[], b: string[]) => { const A = new Set(a), B = new Set(b); return [...A].filter((x) => B.has(x)).length / new Set([...a, ...b]).size; };
const basics = (d: string[]) => d.filter((x) => getCard(x).region === 'Basics').length / d.length;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

interface Part { owned?: number[]; complete?: number[]; games: number; newWins: number; overlapNew: number[]; overlapOld: number[]; basicsNew: number[]; basicsOld: number[]; samples: string[] }

describe.skipIf(!process.env.BUILDER)('player bot decks', () => {
  it('measures round-3 bot decks, new against old', async () => {
    const tag = process.env.TAG ?? 'x';
    if (process.env.MERGE) {
      const parts: Part[] = fs.readdirSync('scripts/out').filter((f) => f.startsWith(`builder-${tag}-`) && f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8')));
      const g = parts.reduce((a, p) => a + p.games, 0), w = parts.reduce((a, p) => a + p.newWins, 0);
      const lines = [
        `run ${tag}: round-${ROUNDS} bot decks, new builder against old`,
        `new deck win rate: ${Math.round((w / g) * 100)}% (${g} games)`,
        `overlap between bots' decks in a game (Jaccard, lower = more varied): new ${mean(parts.flatMap((p) => p.overlapNew)).toFixed(2)}, old ${mean(parts.flatMap((p) => p.overlapOld)).toFixed(2)}`,
        `Acropolis share of bot decks: new ${Math.round(mean(parts.flatMap((p) => p.basicsNew)) * 100)}%, old ${Math.round(mean(parts.flatMap((p) => p.basicsOld)) * 100)}%`,
        `regional cards a new bot owns by then: ${mean(parts.flatMap((p) => p.owned ?? [])).toFixed(1)}; of its theme's 20-card target: ${mean(parts.flatMap((p) => p.complete ?? [])).toFixed(1)}`,
        '', ...parts.flatMap((p) => p.samples),
      ];
      fs.writeFileSync(`scripts/out/builder-${tag}.txt`, lines.join('\n') + '\n');
      return;
    }
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const seeds = +(process.env.SEEDS ?? 1);
    const part: Part = { games: 0, newWins: 0, overlapNew: [], overlapOld: [], basicsNew: [], basicsOld: [], samples: [] };
    for (let k = 0; k < seeds; k++) {
      const seed = 7000 + shard + k * shards;
      const nd = await decksAt(NEW, seed), od = await decksAt(OLD, seed);
      const pairs = (ds: string[][]) => ds.flatMap((a, i) => ds.slice(i + 1).map((b) => jaccard(a, b)));
      part.overlapNew.push(...pairs(nd)); part.overlapOld.push(...pairs(od));
      part.basicsNew.push(...nd.map(basics)); part.basicsOld.push(...od.map(basics));
      for (const [i, d] of nd.entries()) {
        const regions = new Map<string, number>();
        for (const x of d) regions.set(getCard(x).region, (regions.get(getCard(x).region) ?? 0) + 1);
        part.samples.push(`seed ${seed} bot ${i + 1} [${[...regions].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(', ')}]: ${[...d].sort().map((x) => getCard(x).name).join(', ')}`);
      }
      for (const [i, a] of nd.entries()) for (const [j, b] of od.entries()) {
        const s = seed * 100 + i * 10 + j;
        part.newWins += await play(a, b, s) + (1 - await play(b, a, s + 1));
        part.games += 2;
      }
      part.owned = ownedRegional; part.complete = complete;
      fs.writeFileSync(`scripts/out/builder-${tag}-${shard}.json`, JSON.stringify(part));
    }
  }, 6 * 3600e3);
});
