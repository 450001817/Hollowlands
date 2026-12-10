// Tunes every wild husk's deck for each tier by simulation, and writes them to src/campaign/wild-decks.json.
//   OPT=1 SHARD=0/12 npx vitest run src/bench/wild-optimize     (one process per shard; then OPT=1 MERGE=1)
// Each deck is hill-climbed one card at a time, every candidate judged on the same games against drafted player decks
// (the wild side piloted as in real battles, depth 2). The tiers differ in what they may use and what they aim for:
//  * tier 1, thematic: its region's and the Acropolis's non-rare cards, mostly on its plan, cheap spells only; aimed at
//    a win rate in T1_BAND (beatable, never trivial);
//  * tier 2, focused: its region's and the Acropolis's cards, at least FOCUS of the 10 on its plan; aimed at T2_BAND;
//  * tier 3, meta: any region's cards, started from the challenge decks' cores with the husk set in; as strong as it gets.
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { Game } from '../game/engine';
import { getCard } from '../game/cards';
import { CHALLENGE_DECKS, copyLimit } from '../game/decks';
import { power } from '../game/power';
import { Campaign, autoBuild } from '../campaign/campaign';
import { T1_MAX_SPELLS, WILD_DECK_SIZE, WILD_REGIONS, bossCopies, creatureDeck, focusedDeck, onPlan, planFloor, regionCreatures, tierPool } from '../campaign/regions';
import { Rng } from '../campaign/rng';
import type { CardDef, PlayerId, Region } from '../game/types';

type Tier = 1 | 2 | 3;
const T1_BAND: [number, number] = [0.36, 0.46];
const T2_BAND: [number, number] = [0.62, 0.72];
/** Tier 2: on-plan husks besides the husk itself (if any exist). The on-plan floor is planFloor's. */
const FOCUS_KIN = 2;

function playerDecks(): string[][] {
  const out: string[][] = [];
  for (let seed = 1; seed <= 6; seed++) {
    const c = Campaign.create({ players: 4, seed: 1000 + seed });
    while (c.s.phase === 'draft') c.draftPick(0);
    for (const p of c.s.players) out.push(autoBuild(p.deck));
  }
  return out;
}
const PANEL = playerDecks();

async function play(player: string[], wild: string[], arena: Region | undefined, seed: number): Promise<number> {
  const g = Game.create({ decks: [player, wild], names: ['You', 'Wild'], seed, first: (seed & 1) as PlayerId, arena }, [new BotAgent(), new BotAgent()]);
  await g.startAction();
  for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, 2);
  return g.s.winner === 1 ? 1 : g.s.winner === 'draw' || g.s.winner === null ? 0.5 : 0;
}
/** Win rate on a fixed set of games (the same opponents and seeds for every candidate of a husk). */
async function winRate(deck: string[], boss: CardDef, games: number, salt: number): Promise<number> {
  let w = 0;
  for (let k = 0; k < games; k++) {
    const arena = boss.region === 'Basics' ? WILD_REGIONS[k % 4] : boss.region;
    w += await play(PANEL[(k * 7 + salt) % PANEL.length], deck, arena, 50000 + salt * 101 + k);
  }
  return w / games;
}
const bandGap = (wr: number, [lo, hi]: [number, number]) => (wr < lo ? lo - wr : wr > hi ? wr - hi : 0);

/** What each tier may put in a deck, and whether a deck keeps to it. */
function rules(boss: CardDef, tier: Tier) {
  const pool = tierPool(boss, tier), floor = planFloor(boss, tier);
  const ok = (deck: string[]) => {
    if (deck.length !== WILD_DECK_SIZE) return false;
    // (A tier 1 deck too strong for its band may carry fewer copies of the husk.)
    const own = deck.filter((x) => x === boss.id).length;
    if (tier === 1 ? own < 1 || own > bossCopies(boss) : own !== bossCopies(boss)) return false;
    for (const id of new Set(deck)) if (deck.filter((x) => x === id).length > copyLimit(getCard(id))) return false;
    const plan = deck.filter((x) => onPlan(boss, x)).length;
    if (tier === 1) {
      if (plan < floor || deck.filter((x) => getCard(x).type === 'spell').length > T1_MAX_SPELLS) return false;
      if (deck.some((x) => x !== boss.id && getCard(x).type === 'creature' && !onPlan(boss, x) && getCard(x).region !== boss.region)) return false;
    }
    if (tier === 2) {
      if (plan < floor) return false;
      const kin = deck.filter((x) => x !== boss.id && getCard(x).type === 'creature' && onPlan(boss, x)).length;
      if (kin < Math.min(FOCUS_KIN, kinAvailable)) return false;
    }
    return true;
  };
  const kinAvailable = pool.filter((c) => c.type === 'creature' && onPlan(boss, c.id)).length;
  /** Bring a deck within the rules: off-plan cards give way to strong on-plan ones, extra spells to husks. */
  const repair = (d: string[], rng: Rng): string[] => {
    const deck = [...d];
    const onPlanPool = pool.filter((c) => onPlan(boss, c.id));
    for (let k = 0; !ok(deck) && k < 40; k++) {
      const off = deck.map((x, i) => ({ x, i })).filter((o) => o.x !== boss.id && !onPlan(boss, o.x)).sort((a, b) => power(a.x) - power(b.x));
      const needKin = tier === 2 && deck.filter((x) => x !== boss.id && getCard(x).type === 'creature' && onPlan(boss, x)).length < Math.min(FOCUS_KIN, kinAvailable);
      const spellsFull = tier === 1 && deck.filter((x) => getCard(x).type === 'spell').length >= T1_MAX_SPELLS;
      const from = needKin || spellsFull ? onPlanPool.filter((c) => c.type === 'creature') : onPlanPool;
      const choices = from.filter((c) => deck.filter((x) => x === c.id).length < copyLimit(c)).sort((a, b) => power(b.id) - power(a.id)).slice(0, 4);
      if (!choices.length) break;
      // Off-plan cards go first (spells before husks when the spell slots are full), then spells.
      const offSpell = spellsFull ? off.find((o) => getCard(o.x).type === 'spell') : undefined;
      const drop = offSpell ?? off[0] ?? deck.map((x, i) => ({ x, i })).filter((o) => o.x !== boss.id && getCard(o.x).type === 'spell')[0];
      if (!drop) break;
      deck.splice(drop.i, 1);
      deck.push(rng.pick(choices).id);
    }
    return deck.sort();
  };
  return { pool, ok, repair };
}

/** One card out, one in: another copy of a card already in, or a new card from the pool. */
function mutate(deck: string[], boss: CardDef, pool: CardDef[], rng: Rng, tier: Tier, dir = 1): string[] {
  const next = [...deck];
  const own = next.filter((x) => x === boss.id).length;
  const out = next.map((x, i) => ({ x, i })).filter((o) => o.x !== boss.id || (tier === 1 && dir < 0 && own > 1 && rng.chance(0.5)));
  next.splice(rng.pick(out).i, 1);
  let add: string;
  if (rng.chance(0.35)) add = rng.pick(next.filter((x) => x !== boss.id) .length ? next.filter((x) => x !== boss.id) : [pool[0].id]);
  else {
    // Tier 1 picks evenly among its theme; the others lean on measured power.
    // (dir -1: the deck is too strong for its band, so weaker cards are tried more often.)
    const w = pool.map((c) => (tier === 1 && dir >= 0 ? (onPlan(boss, c.id) ? 3 : 1) : Math.exp((dir * (power(c.id) - 50)) / 2)));
    add = rng.weighted(pool, w).id;
  }
  next.push(add);
  return next.sort();
}

/** A challenge deck's core with the husk set in: its most-played cards the tier allows, then filled from the husk's plan. */
function metaSeed(boss: CardDef, cards: string[], pool: Set<string>): string[] {
  const deck: string[] = Array(bossCopies(boss)).fill(boss.id);
  const counts = new Map<string, number>();
  for (const id of cards) if (pool.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const [id, n] of [...counts].sort((a, b) => b[1] - a[1] || power(b[0]) - power(a[0]))) {
    for (let k = 0; k < Math.min(n, 2) && deck.length < WILD_DECK_SIZE; k++) deck.push(id);
  }
  return deck.slice(0, WILD_DECK_SIZE);
}

type Out = Record<string, { t1?: string[]; t2?: string[]; t3?: string[]; wr?: Record<string, number> }>;

async function tune(boss: CardDef, tier: Tier, idx: number, log: string[]): Promise<{ deck: string[]; wr: number }> {
  const { pool, ok, repair } = rules(boss, tier);
  const rng = new Rng(idx * 31 + tier);
  const G = +(process.env.EVAL_GAMES ?? 32), STEPS = +(process.env.STEPS ?? 24);
  const salt = idx * 3 + tier;
  const band = tier === 1 ? T1_BAND : T2_BAND;
  const dirOf = (wr: number) => (tier === 3 || wr < band[0] ? 1 : wr > band[1] ? -1 : 0);
  // (MARGIN narrows the band the search aims at, so noise in its games is less likely to carry a deck out of it.)
  const m = +(process.env.MARGIN ?? 0), inner = (b: [number, number]): [number, number] => [b[0] + m, b[1] - m];
  const score = (wr: number) => (tier === 1 ? -bandGap(wr, inner(T1_BAND)) : tier === 2 ? -bandGap(wr, inner(T2_BAND)) : wr);
  // Starting points.
  const starts: string[][] = [creatureDeck(boss.id, new Rng(idx), tier), tier === 1 ? creatureDeck(boss.id, new Rng(idx), 1) : focusedDeck(boss, new Rng(idx), tier === 3)];
  if (tier === 3) {
    const ids = new Set(pool.map((c) => c.id));
    for (const d of CHALLENGE_DECKS) starts.push(metaSeed(boss, d.cards, ids));
  }
  let best: string[] | null = null, bestWr = 0, bestScore = -Infinity;
  for (const s of starts) {
    let d = [...s];
    // Fill or repair a start so it keeps the tier's rules.
    for (let k = 0; d.length < WILD_DECK_SIZE && k < 200; k++) { const c = rng.pick(pool); if (d.filter((x) => x === c.id).length < Math.min(2, copyLimit(c))) d.push(c.id); }
    d = d.filter((x) => x === boss.id || pool.some((c) => c.id === x));
    for (let k = 0; d.length < WILD_DECK_SIZE && k < 200; k++) { const c = rng.pick(pool); if (d.filter((x) => x === c.id).length < Math.min(2, copyLimit(c))) d.push(c.id); }
    d = repair(d, rng);
    for (let k = 0; !ok(d) && k < 300; k++) d = mutate(d, boss, pool, rng, tier);
    if (!ok(d)) continue;
    const wr = await winRate(d, boss, G, salt);
    if (score(wr) > bestScore) { best = d; bestWr = wr; bestScore = score(wr); }
  }
  if (!best) return { deck: creatureDeck(boss.id, new Rng(idx), tier), wr: -1 };
  for (let step = 0; step < STEPS; step++) {
    if (tier !== 3 && bestScore === 0) break; // in its band: done
    let cand = mutate(best, boss, pool, rng, tier, dirOf(bestWr));
    for (let k = 0; !ok(cand) && k < 50; k++) cand = mutate(best, boss, pool, rng, tier, dirOf(bestWr));
    if (!ok(cand) || cand.join() === best.join()) continue;
    // Toward the band: a deck above it tries weaker cards, one below it stronger ones (the score decides).
    const wr = await winRate(cand, boss, G, salt);
    if (score(wr) > bestScore) { best = cand; bestWr = wr; bestScore = score(wr); }
  }
  // An honest measure on fresh games.
  const fresh = await winRate(best, boss, 48, salt + 9973);
  log.push(`${boss.id} t${tier}: search ${Math.round(bestWr * 100)}% fresh ${Math.round(fresh * 100)}%  ${best.map((x) => getCard(x).name).join(', ')}`);
  return { deck: best, wr: fresh };
}

function bosses(): CardDef[] {
  const seen = new Set<string>();
  const out: CardDef[] = [];
  for (const r of [...WILD_REGIONS, 'Basics' as const]) for (const c of regionCreatures(r)) if (!seen.has(c.id)) { seen.add(c.id); out.push(c); }
  return out;
}

describe.skipIf(!process.env.OPT)('wild deck tuning', () => {
  it('tunes each husk\'s deck at every tier', async () => {
    if (process.env.MERGE) {
      const all: Out = {};
      const lines: string[] = [];
      // Tier by tier, oldest file first, so a later run's deck wins.
      const files = fs.readdirSync('scripts/out').filter((f) => /^wildopt-\d+\.json$/.test(f))
        .sort((a, b) => fs.statSync(`scripts/out/${a}`).mtimeMs - fs.statSync(`scripts/out/${b}`).mtimeMs);
      for (const f of files) {
        const part: Out = JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8'));
        for (const [id, x] of Object.entries(part)) all[id] = { ...all[id], ...x, wr: { ...all[id]?.wr, ...x.wr } };
      }
      const decks: Out = JSON.parse(fs.readFileSync('src/campaign/wild-decks.json', 'utf8'));
      const wrs: Record<string, Record<string, number>> = fs.existsSync('scripts/out/wildopt-wr.json') ? JSON.parse(fs.readFileSync('scripts/out/wildopt-wr.json', 'utf8')) : {};
      for (const id of Object.keys(all)) {
        decks[id] = { ...decks[id] };
        for (const t of ['t1', 't2', 't3'] as const) if (all[id][t]) { decks[id][t] = all[id][t]; (wrs[id] ??= {})[t] = all[id].wr![t]; }
      }
      fs.writeFileSync('scripts/out/wildopt-wr.json', JSON.stringify(wrs));
      for (const id of Object.keys(wrs)) all[id] = { wr: wrs[id] };
      const sorted: Out = {};
      for (const id of Object.keys(decks).sort()) sorted[id] = decks[id];
      fs.writeFileSync('src/campaign/wild-decks.json', JSON.stringify(sorted, null, 1) + '\n');
      for (const t of ['t1', 't2', 't3']) {
        const xs = Object.values(all).map((x) => x.wr?.[t]).filter((x): x is number => x !== undefined && x >= 0);
        lines.push(`${t}: mean ${Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100)}%, min ${Math.round(Math.min(...xs) * 100)}%, max ${Math.round(Math.max(...xs) * 100)}% (${xs.length} husks)`);
      }
      fs.writeFileSync('scripts/out/wildopt.txt', lines.join('\n') + '\n');
      return;
    }
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const tiers = (process.env.TIERS ?? '1,2,3').split(',').map(Number) as Tier[];
    const only = process.env.ONLY?.split(',');
    const out: Out = {};
    const log: string[] = [];
    for (const [idx, boss] of bosses().entries()) {
      if (idx % shards !== shard || (only && !only.includes(boss.id))) continue;
      out[boss.id] = { wr: {} };
      for (const t of tiers) {
        const r = await tune(boss, t, idx, log);
        out[boss.id][`t${t}` as 't1'] = r.deck;
        out[boss.id].wr![`t${t}`] = r.wr;
        fs.writeFileSync(`scripts/out/wildopt-${shard + +(process.env.FILE_OFFSET ?? 0)}.json`, JSON.stringify(out));
        fs.writeFileSync(`scripts/out/wildopt-${shard + +(process.env.FILE_OFFSET ?? 0)}.log`, log.join('\n') + '\n');
      }
    }
  }, 12 * 3600e3);
});

