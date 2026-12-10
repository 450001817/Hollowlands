// Wild husk battles, bot against bot: every wild husk's deck at each tier against drafted player decks. Skipped
// normally; run with:
//   WILD=1 GAMES=4 SHARD=0/8 npx vitest run src/bench/wild-battles     (then MERGE=1 for the table)
// The wild side plays as in real battles (depth 2, in its home region). Player decks are first-round drafts (every
// seat of a few simulated games, auto-built). TAG names the run (scripts/out/wild-<TAG>-<shard>.json).
// TRACE_WILD="<husk id>:<tier>" SEED=n writes one game's log to scripts/out/wild-trace.txt instead.
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { Game } from '../game/engine';
import { getCard } from '../game/cards';
import { Campaign, autoBuild } from '../campaign/campaign';
import { WILD_REGIONS, archetypeOf, creatureDeck, regionCreatures } from '../campaign/regions';
import { Rng } from '../campaign/rng';
import * as oldDecks from './old-regions';
import type { PlayerId, Region } from '../game/types';

type Tier = 1 | 2 | 3;
/** Every seat's auto-built deck from a few simulated drafts. */
function playerDecks(n = 6): string[][] {
  const out: string[][] = [];
  for (let seed = 1; out.length < n * 4 && seed <= n; seed++) {
    const c = Campaign.create({ players: 4, seed: 1000 + seed });
    while (c.s.phase === 'draft') c.draftPick(0);
    for (const p of c.s.players) out.push(autoBuild(p.deck));
  }
  return out;
}
/** The husks met in the wilds of each region: its own and the Acropolis's wanderers. */
function wildHusks(): { id: string; region: Region }[] {
  const out: { id: string; region: Region }[] = [];
  for (const r of WILD_REGIONS) for (const c of regionCreatures(r)) out.push({ id: c.id, region: r });
  WILD_REGIONS.forEach((r, k) => { for (const c of regionCreatures('Basics')) if (k === c.id.length % 4) out.push({ id: c.id, region: r }); });
  return out;
}

async function play(player: string[], wild: string[], arena: Region, seed: number, log?: string[]): Promise<PlayerId | 'draw'> {
  const g = Game.create({ decks: [player, wild], names: ['You', 'Wild'], seed, first: (seed & 1) as PlayerId, arena }, [new BotAgent(), new BotAgent()]);
  await g.startAction();
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) {
    const p = g.s.active, n = g.s.log.length;
    if (log) { const me = g.pl(p); log.push(`[${p ? 'Wild' : 'You'}] hand: ${me.hand.map((i) => g.def(i).name).join(', ')} | pool: ${me.spells.map((i) => g.def(i).name).join(', ')} | souls ${g.availableSouls(p)}`); }
    await runBotTurn(g, p, 0, +(process.env.DEPTH ?? 2) as 1 | 2);
    if (log) {
      log.push(...g.s.log.slice(n).map((l) => '   ' + l));
      log.push('   board: ' + g.s.units.map((u) => `${u.owner ? 'W' : 'Y'}:${u.stack.map((i) => g.def(i).name).join('+')}${u.faceDown ? '(hidden)' : ''}@${u.pos.r}${u.pos.c}`).join(' '));
    }
  }
  return g.s.winner ?? 'draw';
}

describe.skipIf(!process.env.WILD && !process.env.TRACE_WILD)('wild battles', () => {
  it('plays wild husk decks at every tier against drafted decks', async () => {
    const tag = process.env.TAG ?? 'base';
    const decks = playerDecks();
    if (process.env.TRACE_WILD) {
      const [id, t] = process.env.TRACE_WILD.split(':');
      const seed = +(process.env.SEED ?? 1);
      const wild = creatureDeck(id, new Rng(seed), +(t ?? 1) as Tier);
      const log = [`wild deck: ${wild.map((x) => getCard(x).name).join(', ')}`, `your deck: ${decks[seed % decks.length].map((x) => getCard(x).name).join(', ')}`];
      const region = WILD_REGIONS.find((r) => getCard(id).region === r) ?? 'Bloodflats';
      log.push(`winner: ${await play(decks[seed % decks.length], wild, region, seed, log)}`);
      fs.writeFileSync('scripts/out/wild-trace.txt', log.join('\n'));
      return;
    }
    if (process.env.MERGE) {
      const all: { tier: Tier; id: string; plan: string; w: number }[] = [];
      for (const f of fs.readdirSync('scripts/out').filter((f) => f.startsWith(`wild-${tag}-`) && f.endsWith('.json'))) all.push(...JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8')));
      const pct = (xs: { w: number }[]) => (xs.length ? `${Math.round((xs.reduce((s, x) => s + x.w, 0) / xs.length) * 100)}%`.padStart(5) + ` (${xs.length})` : '-');
      const lines = [`run ${tag}: wild husk win rate (draws count half)`];
      for (const t of [1, 2, 3] as Tier[]) lines.push(`tier ${t}: ${pct(all.filter((x) => x.tier === t))}`);
      const plans = [...new Set(all.map((x) => x.plan))].sort();
      lines.push('', `${'plan'.padEnd(12)}${['t1', 't2', 't3'].map((x) => x.padStart(12)).join('')}`);
      for (const p of plans) lines.push(`${p.padEnd(12)}${([1, 2, 3] as Tier[]).map((t) => pct(all.filter((x) => x.plan === p && x.tier === t)).padStart(12)).join('')}`);
      const byId = [...new Set(all.map((x) => x.id))].map((id) => ({ id, r: ([1, 2, 3] as Tier[]).map((t) => all.filter((x) => x.id === id && x.tier === t)) }));
      lines.push('', 'by husk (t1 / t2 / t3):');
      for (const { id, r } of byId.sort((a, b) => a.id.localeCompare(b.id))) lines.push(`${id.padEnd(22)}${r.map((xs) => pct(xs).padStart(12)).join('')}`);
      fs.writeFileSync(`scripts/out/wild-${tag}.txt`, lines.join('\n') + '\n');
      return;
    }
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const N = +(process.env.GAMES ?? 4);
    const tiers = (process.env.TIERS ?? '1,2,3').split(',').map(Number) as Tier[];
    const husks = wildHusks();
    const out: { tier: Tier; id: string; plan: string; w: number }[] = [];
    let job = 0;
    for (const t of tiers) for (const h of husks) for (let k = 0; k < N; k++) {
      if (job++ % shards !== shard) continue;
      const seed = 7919 * job + 17;
      const wild = process.env.OLD_DECKS ? oldDecks.creatureDeck(h.id, new Rng(seed)) : creatureDeck(h.id, new Rng(seed), t);
      const w = await play(decks[seed % decks.length], wild, h.region, seed);
      out.push({ tier: t, id: h.id, plan: archetypeOf(getCard(h.id)), w: w === 1 ? 1 : w === 'draw' ? 0.5 : 0 });
    }
    fs.writeFileSync(`scripts/out/wild-${tag}-${shard}.json`, JSON.stringify(out));
  }, 6 * 3600e3);
});
