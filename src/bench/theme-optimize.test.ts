// Tunes each bot theme's 20-card target deck by simulation and writes them to src/campaign/bot-themes.json.
//   THEMES=1 SHARD=0/12 npx vitest run src/bench/theme-optimize     (one process per shard; then THEMES=1 MERGE=1)
// Each theme starts from its seed deck (botplan.seedDeck) and is hill-climbed one card at a time, keeping at least
// THEME_REGIONAL of its region's cards, against a panel of drafted decks, the challenge decks and the other themes'
// seed decks (what bots meet by round 3). Every candidate plays the same games.
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { Game } from '../game/engine';
import { getCard } from '../game/cards';
import { CHALLENGE_DECKS } from '../game/decks';
import { power } from '../game/power';
import { Campaign, autoBuild } from '../campaign/campaign';
import { THEME_DECK, THEME_REGIONAL, copyCap, seedDeck, themeKeys, themePool } from '../campaign/botplan';
import { Rng } from '../campaign/rng';
import type { PlayerId } from '../game/types';

function panel(): string[][] {
  const out: string[][] = [];
  for (let seed = 1; seed <= 3; seed++) {
    const c = Campaign.create({ players: 4, seed: 1000 + seed });
    while (c.s.phase === 'draft') c.draftPick(0);
    for (const p of c.s.players) out.push(autoBuild(p.deck));
  }
  for (const d of CHALLENGE_DECKS) out.push(d.cards);
  for (const k of themeKeys()) out.push(seedDeck(k.region, k.plan));
  return out;
}
const PANEL = panel();

async function play(a: string[], b: string[], seed: number): Promise<number> {
  const g = Game.create({ decks: [a, b], names: ['A', 'B'], seed, first: (seed & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
  await g.startAction();
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, +(process.env.DEPTH ?? 1));
  return g.s.winner === 0 ? 1 : g.s.winner === 1 ? 0 : 0.5;
}
async function winRate(deck: string[], games: number, salt: number): Promise<number> {
  let w = 0;
  for (let k = 0; k < games; k++) w += await play(deck, PANEL[(k * 5 + salt) % PANEL.length], 90000 + salt * 131 + k);
  return w / games;
}

describe.skipIf(!process.env.THEMES)('bot theme tuning', () => {
  it('tunes each theme\'s target deck', async () => {
    if (process.env.MERGE) {
      const all: Record<string, { deck: string[]; wr: number }> = {};
      const lines: string[] = [];
      for (const f of fs.readdirSync('scripts/out').filter((f) => /^themeopt-\d+\.json$/.test(f))) {
        const part = JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8')) as Record<string, { deck: string[]; wr: number; seedWr: number }>;
        // A tuned deck that did worse than its seed on fresh games is left out (the seed is used).
        for (const [id, x] of Object.entries(part)) {
          all[id] = x.wr >= x.seedWr ? { deck: x.deck, wr: x.wr } : { deck: [], wr: x.seedWr };
          lines.push(`${id}: ${Math.round(x.seedWr * 100)}% → ${Math.round(x.wr * 100)}%${x.wr >= x.seedWr ? '' : ' (kept the seed)'}  ${x.deck.map((c) => getCard(c).name).join(', ')}`);
        }
      }
      const sorted: Record<string, { deck: string[]; wr: number }> = {};
      for (const id of Object.keys(all).sort()) sorted[id] = { deck: [...all[id].deck].sort(), wr: Math.round(all[id].wr * 100) / 100 };
      fs.writeFileSync('src/campaign/bot-themes.json', JSON.stringify(sorted, null, 1) + '\n');
      fs.writeFileSync('scripts/out/themeopt.txt', lines.sort().join('\n') + '\n');
      return;
    }
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const G = +(process.env.EVAL_GAMES ?? 40), STEPS = +(process.env.STEPS ?? 40);
    const out: Record<string, { deck: string[]; wr: number; seedWr: number }> = {};
    for (const [idx, k] of themeKeys().entries()) {
      if (idx % shards !== shard) continue;
      const rng = new Rng(idx * 17 + 3);
      const pool = themePool(k.region);
      const regional = (d: string[]) => d.filter((x) => getCard(x).region === k.region).length;
      const ok = (d: string[]) => d.length === THEME_DECK && regional(d) >= THEME_REGIONAL && [...new Set(d)].every((x) => d.filter((y) => y === x).length <= copyCap(x));
      let best = seedDeck(k.region, k.plan);
      let bestWr = await winRate(best, G, idx);
      const seedWr = bestWr;
      for (let step = 0; step < STEPS; step++) {
        const cand = [...best];
        // One card out; in its place another copy of a card already in, or a new card (stronger ones more often).
        cand.splice(rng.int(cand.length), 1);
        const add = rng.chance(0.35) ? rng.pick(cand) : rng.weighted(pool, pool.map((x) => Math.exp((power(x) - 50) / 3)));
        cand.push(add);
        if (!ok(cand) || cand.slice().sort().join() === best.slice().sort().join()) continue;
        const wr = await winRate(cand, G, idx);
        if (wr > bestWr) { best = cand; bestWr = wr; }
      }
      const fresh = await winRate(best, 60, idx + 7777);
      const seedFresh = await winRate(seedDeck(k.region, k.plan), 60, idx + 7777);
      out[k.id] = { deck: best, wr: fresh, seedWr: seedFresh };
      fs.writeFileSync(`scripts/out/themeopt-${shard}.json`, JSON.stringify(out));
    }
  }, 12 * 3600e3);
});
