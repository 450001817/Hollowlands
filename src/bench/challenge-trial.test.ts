// Candidate decks against the current challenge decks, bot against bot. Skipped normally; run with:
//   TRIAL=1 GAMES=40 npx vitest run src/bench/challenge-trial
// Candidates come from scripts/out/candidates.json (a { name: cards[] } map). SHARD=i/n splits the pairs over processes;
// MERGE=1 prints the table from every shard's results (scripts/out/trial-*.json).
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CHALLENGE_DECKS, validateDeck } from '../game/decks';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

type Results = Record<string, Record<string, number>>;

describe.skipIf(!process.env.TRIAL)('challenge trial', () => {
  it('plays every candidate against every challenge deck', async () => {
    const cands: Record<string, string[]> = JSON.parse(fs.readFileSync('scripts/out/candidates.json', 'utf8'));
    const champs = Object.fromEntries(CHALLENGE_DECKS.map((d) => [d.name, d.cards]));
    if (process.env.MERGE) {
      const wins: Results = {};
      for (const f of fs.readdirSync('scripts/out').filter((f) => /^trial-\d+\.json$/.test(f))) {
        for (const [a, row] of Object.entries(JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8')) as Results)) Object.assign((wins[a] ??= {}), row);
      }
      const cols = Object.keys(champs);
      // Averages skip the decks a row never met (its own mirror): vs the challenge decks, and vs the whole field.
      const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
      const avg = (a: string) => mean(cols.filter((b) => wins[a]?.[b] !== undefined).map((b) => wins[a][b]));
      const all = (a: string) => mean(Object.values(wins[a] ?? {}));
      const pct = (x: number | undefined) => (x === undefined ? '-' : `${Math.round(x * 100)}`);
      const lines = [`${''.padEnd(22)}${cols.map((c) => c.slice(0, 8).padStart(9)).join('')}  vs-chal  vs-all`];
      for (const a of Object.keys(wins).sort((x, y) => avg(y) - avg(x))) lines.push(`${a.slice(0, 21).padEnd(22)}${cols.map((b) => pct(wins[a][b]).padStart(9)).join('')}${pct(avg(a)).padStart(9)}${pct(all(a)).padStart(8)}`);
      fs.writeFileSync('scripts/out/trial.txt', lines.join('\n') + '\n');
      return;
    }
    for (const [n, cards] of Object.entries(cands)) expect(validateDeck(cards), n).toEqual([]);
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const N = +(process.env.GAMES ?? 20), depth = +(process.env.DEPTH ?? 2) as 1 | 2; // real challenge matches use depth 2
    const wins: Results = {};
    let pair = 0;
    const field = process.env.SELF ? { ...champs, ...cands } : champs; // SELF=1: candidates also meet each other
    for (const [a, da] of Object.entries(cands)) for (const [b, db] of Object.entries(field)) {
      if (a === b || pair++ % shards !== shard) continue;
      let wa = 0;
      for (let k = 0; k < N; k++) {
        const g = Game.create({ decks: [da, db], names: ['A', 'B'], seed: 7000 + k * 31 + pair * 7, first: (k & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
        await g.startAction();
        for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, depth);
        wa += g.s.winner === 0 ? 1 : g.s.winner === 1 ? 0 : 0.5;
      }
      (wins[a] ??= {})[b] = wa / N;
    }
    fs.mkdirSync('scripts/out', { recursive: true });
    fs.writeFileSync(`scripts/out/trial-${shard}.json`, JSON.stringify(wins));
  }, 7_200_000);
});
