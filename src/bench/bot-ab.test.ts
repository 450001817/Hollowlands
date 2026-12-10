// The current bot against the frozen baseline (bot-baseline.ts), by the kind of deck each pilots. Skipped normally:
//   AB=1 SHARD=0/8 GAMES=2 npx vitest run src/bench/bot-ab      (then AB=1 MERGE=1 for scripts/out/ab-<TAG>.txt)
// Every pairing is played twice, each bot piloting each side once. Reported per deck kind: how often the deck wins
// when the new bot pilots it, and when the baseline does (against the same opponents, piloted by the other bot).
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import * as base from './bot-baseline';
import { getCard } from '../game/cards';
import { CHALLENGE_DECKS } from '../game/decks';
import { Game } from '../game/engine';
import { Campaign, autoBuild } from '../campaign/campaign';
import { WILD_REGIONS, archetypeOf, creatureDeck, regionCreatures } from '../campaign/regions';
import { Rng } from '../campaign/rng';
import type { Agent, PlayerId, Region } from '../game/types';

type Side = { agent: () => Agent; turn: (g: Game, p: PlayerId) => Promise<void> };
const NEW: Side = { agent: () => new BotAgent(), turn: (g, p) => runBotTurn(g, p, 0, 2) };
const OLD: Side = { agent: () => new base.BotAgent(), turn: (g, p) => base.runBotTurn(g, p, 0, 2) };

function playerDecks(): string[][] {
  const out: string[][] = [];
  for (let seed = 1; seed <= 6; seed++) {
    const c = Campaign.create({ players: 4, seed: 1000 + seed });
    while (c.s.phase === 'draft') c.draftPick(0);
    for (const p of c.s.players) out.push(autoBuild(p.deck));
  }
  return out;
}
type Job = { kind: string; deck: string[]; opp: string[]; arena?: Region; seed: number };
function jobs(n: number): Job[] {
  const drafted = playerDecks();
  const out: Job[] = [];
  let s = 1;
  for (const r of WILD_REGIONS) for (const c of [...regionCreatures(r), ...regionCreatures('Basics').filter((b) => b.id.length % 4 === WILD_REGIONS.indexOf(r))]) {
    const plan = archetypeOf(c);
    const kind = plan === 'horde' || plan === 'stealth' ? `wild-${plan}` : 'wild-other';
    for (let k = 0; k < n; k++) { const seed = 104729 * s++; out.push({ kind, deck: creatureDeck(c.id, new Rng(seed), (1 + (seed % 3)) as 1 | 2 | 3), opp: drafted[seed % drafted.length], arena: r, seed }); }
  }
  for (const a of CHALLENGE_DECKS) for (const b of CHALLENGE_DECKS) if (a !== b) for (let k = 0; k < n; k++) out.push({ kind: 'challenge', deck: a.cards, opp: b.cards, seed: 7 * s++ });
  return out;
}

async function play(j: Job, pilot: Side, foe: Side): Promise<number> {
  // The deck under test sits in seat 1 (where the wild bot sits in real battles); first player alternates.
  const g = Game.create({ decks: [j.opp, j.deck], names: ['A', 'B'], seed: j.seed, first: (j.seed & 1) as PlayerId, arena: j.arena }, [foe.agent(), pilot.agent()]);
  await g.startAction();
  const sides = [foe, pilot];
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) await sides[g.s.active].turn(g, g.s.active);
  return g.s.winner === 1 ? 1 : g.s.winner === 0 ? 0 : 0.5;
}

describe.skipIf(!process.env.AB)('bot A/B', () => {
  it('new bot vs baseline by deck kind', async () => {
    const tag = process.env.TAG ?? 'ab';
    if (process.env.MERGE) {
      const rows: { kind: string; byNew: number; byOld: number }[] = [];
      for (const f of fs.readdirSync('scripts/out').filter((f) => f.startsWith(`ab-${tag}-`) && f.endsWith('.json'))) rows.push(...JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8')));
      const pct = (x: number, n: number) => `${Math.round((x / Math.max(1, n)) * 100)}%`;
      const lines = [`run ${tag}: the deck's win rate when piloted by each bot`, `${'kind'.padEnd(16)}${'new'.padStart(8)}${'baseline'.padStart(10)}${'games'.padStart(8)}`];
      for (const k of [...new Set(rows.map((r) => r.kind))].sort().concat('ALL')) {
        const xs = k === 'ALL' ? rows : rows.filter((r) => r.kind === k);
        lines.push(`${k.padEnd(16)}${pct(xs.reduce((a, r) => a + r.byNew, 0), xs.length).padStart(8)}${pct(xs.reduce((a, r) => a + r.byOld, 0), xs.length).padStart(10)}${String(xs.length).padStart(8)}`);
      }
      const all = rows.reduce((a, r) => a + r.byNew + (1 - r.byOld), 0) / Math.max(1, rows.length * 2);
      lines.push(`new bot wins ${Math.round(all * 100)}% of all games against the baseline`);
      fs.writeFileSync(`scripts/out/ab-${tag}.txt`, lines.join('\n') + '\n');
      return;
    }
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const out: { kind: string; byNew: number; byOld: number }[] = [];
    const all = jobs(+(process.env.GAMES ?? 1)).filter((j) => !process.env.ONLY || j.kind.startsWith(process.env.ONLY));
    for (const [i, j] of all.entries()) {
      if (i % shards !== shard) continue;
      out.push({ kind: j.kind, byNew: await play(j, NEW, OLD), byOld: await play(j, OLD, NEW) });
    }
    fs.writeFileSync(`scripts/out/ab-${tag}-${shard}.json`, JSON.stringify(out));
  }, 8 * 3600e3);
});
