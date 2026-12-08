// Brews the strongest deck around a theme: hill climbing over the card pool, scored by win rate against the challenge
// bots (bot against bot, neutral ground). The theme is a name fragment (CORE=Goblin) the deck must keep at least
// MIN_CORE cards of. Skipped normally; run with:
//   BREW=1 CORE=Goblin MIN_CORE=10 SEED=1 ITERS=150 GAMES=8 npx vitest run src/bench/brew-search
// CORE= (empty) brews from the whole pool. OPP=path.json scores against a { name: cards[] } map instead of the
// challenge bots; START=path.json climbs from that list; NAME=x names the output. Writes scripts/out/brew-<CORE>-<SEED>.json. VERIFY=path.json plays a { name: cards[] } map instead, GAMES per opponent.
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CARDS, isConstructedLegal } from '../game/cards';
import { CHALLENGE_DECKS, copyLimit } from '../game/decks';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

function rng(seed: number) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }

/** The decks a brew is scored against: the challenge bots, or OPP=path.json (a { name: cards[] } map). */
const FIELD: { name: string; cards: string[] }[] = process.env.OPP
  ? Object.entries(JSON.parse(fs.readFileSync(process.env.OPP, 'utf8')) as Record<string, string[]>).map(([name, cards]) => ({ name, cards }))
  : CHALLENGE_DECKS;

/** Win rate (draws half) of `deck` against each deck of the field, `n` games each, alternating who goes first. */
async function versus(deck: string[], n: number, seed: number) {
  const per: number[] = [];
  for (const [o, opp] of FIELD.entries()) {
    let w = 0;
    for (let k = 0; k < n; k++) {
      const setup = { decks: [deck, opp.cards] as [string[], string[]], names: ['A', 'B'] as [string, string], seed: seed + k * 101 + o * 7, first: (k & 1) as PlayerId };
      // TRACE=path: the game about to be played, so one that never ends can be replayed.
      if (process.env.TRACE) fs.writeFileSync(process.env.TRACE, JSON.stringify(setup));
      const g = Game.create(setup, [new BotAgent(), new BotAgent()]);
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
        lines.push(`${name.padEnd(28)} avg ${Math.round(r.avg * 100)}%   ${FIELD.map((d, i) => `${d.name.split(' ')[0]} ${Math.round(r.per[i] * 100)}`).join('  ')}`);
      }
      fs.writeFileSync(`scripts/out/brew-verify-${process.env.SEED ?? 0}.txt`, lines.join('\n') + '\n');
      return;
    }
    const core = process.env.CORE ?? 'Goblin', minCore = +(process.env.MIN_CORE ?? 10);
    const seed = +(process.env.SEED ?? 1), iters = +(process.env.ITERS ?? 150);
    const r = rng(seed * 7907);
    // BAN=a,b: cards the deck may not hold. KEEP=a:2,b: cards it must keep at least that many of (default 1), so a
    // tuning climb keeps the deck's plan.
    const ban = new Set((process.env.BAN ?? '').split(',').filter(Boolean));
    const keep = (process.env.KEEP ?? '').split(',').filter(Boolean).map((k) => { const [id, m] = k.split(':'); return [id, +(m ?? 1)] as const; });
    const pool = CARDS.filter((c) => isConstructedLegal(c) && !ban.has(c.id)).map((c) => c.id);
    const coreIds = CARDS.filter((c) => isConstructedLegal(c) && !ban.has(c.id) && c.name.includes(core)).map((c) => c.id);
    const limit = Object.fromEntries(CARDS.map((c) => [c.id, copyLimit(c)]));
    const pick = (a: string[]) => a[Math.floor(r() * a.length)];
    const count = (d: string[], id: string) => d.filter((x) => x === id).length;
    const nCore = (d: string[]) => d.filter((id) => coreIds.includes(id)).length;
    let deck: string[] = [];
    // START=path.json: climb from that list (a brew's output, or a { cards } object) instead of a random one.
    if (process.env.START) deck = (JSON.parse(fs.readFileSync(process.env.START, 'utf8')) as { cards: string[] }).cards.filter((id) => !ban.has(id));
    while (deck.length < 20) { const coreLeft = coreIds.filter((c) => count(deck, c) < limit[c]);
      const id = deck.length < minCore + 2 && coreLeft.length ? pick(coreLeft) : pick(pool); if (count(deck, id) < limit[id]) deck.push(id); }
    let cur = await versus(deck, n, seed * 1000);
    for (let it = 0; it < iters; it++) {
      const next = [...deck];
      for (let k = 0, swaps = 1 + Math.floor(r() * 2); k < swaps; k++) {
        next.splice(Math.floor(r() * next.length), 1);
        let id = r() < 0.35 ? pick(next) : r() < 0.5 && coreIds.length ? pick(coreIds) : pick(pool);
        for (let guard = 0; count(next, id) >= limit[id] && guard < 50; guard++) id = pick(pool);
        if (count(next, id) >= limit[id]) id = deck.find((x) => count(next, x) < limit[x])!;
        next.push(id);
      }
      if (nCore(next) < minCore || keep.some(([id, m]) => count(next, id) < m)) continue;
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
    fs.writeFileSync(`scripts/out/brew-${process.env.NAME ?? (core || 'any')}-${seed}.json`, JSON.stringify({ seed, avg: Math.round(cur.avg * 100), per: cur.per.map((x) => Math.round(x * 100)), deck: counts, cards: deck }, null, 1));
  }, 7_200_000);
});
