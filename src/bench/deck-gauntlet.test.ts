// Round robin of constructed decks, bot against bot, on neutral ground like constructed matches. Used to tune the
// challenge decks. Skipped normally; run with:   GAUNTLET=1 GAMES=40 npx vitest run src/bench/deck-gauntlet
//   CANDIDATES=1   adds the decks in scripts/out/candidates.json (a { name: cards[] } map) to the field.
//   SHARD=i/n      plays every n-th pair only, so several processes can share the work; MERGE=1 then prints the table
//                  from every shard's results (scripts/out/gauntlet-*.json).
import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CHALLENGE_DECKS, PRESET_DECKS, validateDeck } from '../game/decks';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';

type Results = Record<string, Record<string, number>>;

function field() {
  const f: Record<string, string[]> = {};
  for (const d of [...PRESET_DECKS, ...CHALLENGE_DECKS]) f[d.name] = d.cards;
  if (process.env.CANDIDATES) Object.assign(f, JSON.parse(fs.readFileSync('scripts/out/candidates.json', 'utf8')));
  return f;
}

function table(names: string[], wins: Results) {
  const total = (n: string) => { const v = Object.values(wins[n] ?? {}); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : 0; };
  const order = [...names].sort((x, y) => total(y) - total(x));
  const short = (n: string) => n.slice(0, 6).padStart(6);
  const lines = [`${''.padEnd(24)}${order.map(short).join(' ')}   avg`];
  for (const a of order) lines.push(`${a.slice(0, 23).padEnd(24)}${order.map((b) => (a === b || wins[a]?.[b] === undefined ? '     -' : `${Math.round(wins[a][b] * 100)}`.padStart(6))).join(' ')}  ${Math.round(total(a) * 100)}`);
  return lines.join('\n');
}

describe.skipIf(!process.env.GAUNTLET)('deck gauntlet', () => {
  it('plays every pair of decks', async () => {
    const decks = field();
    const names = Object.keys(decks);
    if (process.env.MERGE) {
      const wins: Results = {};
      for (const f of fs.readdirSync('scripts/out').filter((f) => /^gauntlet-\d+\.json$/.test(f))) {
        const part: Results = JSON.parse(fs.readFileSync(`scripts/out/${f}`, 'utf8'));
        for (const [a, row] of Object.entries(part)) Object.assign((wins[a] ??= {}), row);
      }
      const t = table(names.filter((n) => wins[n]), wins);
      fs.writeFileSync('scripts/out/gauntlet.txt', t + '\n');
      return;
    }
    for (const [n, cards] of Object.entries(decks)) expect(validateDeck(cards), n).toEqual([]);
    const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
    const N = +(process.env.GAMES ?? 20), depth = +(process.env.DEPTH ?? 1) as 1 | 2;
    const wins: Results = {};
    let pair = 0;
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
      if (pair++ % shards !== shard) continue;
      const a = names[i], b = names[j];
      let wa = 0, wb = 0;
      for (let k = 0; k < N; k++) {
        const g = Game.create({ decks: [decks[a], decks[b]], names: ['A', 'B'], seed: 9000 + k * 31 + i * 7 + j, first: (k & 1) as PlayerId }, [new BotAgent(), new BotAgent()]);
        await g.startAction();
        for (let guard = 0; g.s.winner === null && guard < 220; guard++) await runBotTurn(g, g.s.active, 0, depth);
        if (g.s.winner === 0) wa++; else if (g.s.winner === 1) wb++; else { wa += 0.5; wb += 0.5; }
      }
      (wins[a] ??= {})[b] = wa / N; (wins[b] ??= {})[a] = wb / N;
    }
    fs.mkdirSync('scripts/out', { recursive: true });
    fs.writeFileSync(`scripts/out/gauntlet-${shard}.json`, JSON.stringify(wins));
    if (shards === 1) fs.writeFileSync('scripts/out/gauntlet.txt', table(names, wins) + '\n');
  }, 3_600_000);
});
