// How fast decks win against a do-nothing opponent (see combo.ts). Skipped normally; run with:
//   COMBO=1 SHUFFLES=40 npx vitest run src/bench/combo-finder
//   DECKS=path.json   a { name: cards[] } map to test instead of the built-in list (the challenge bots and the spawn loop)
import fs from 'fs';
import { describe, it } from 'vitest';
import { CHALLENGE_DECKS } from '../game/decks';
import type { PlayerId } from '../game/types';
import { goldfish, lastWin } from './combo';

const list = (s: string) => s.split(',').flatMap((p) => { const [id, k] = p.trim().split(/\s+/); return Array(+k).fill(id); });

describe.skipIf(!process.env.COMBO)('combo finder', () => {
  it('goldfishes decks', async () => {
    const decks: Record<string, string[]> = process.env.DECKS ? JSON.parse(fs.readFileSync(process.env.DECKS, 'utf8')) : {
      'Spawn loop': list('VampireSpawn 3, UndeadGoliath 3, Bloodboil 2, PrimortialRune 2, SoulHarvest 3, SoulTeather 3, BludRitual 2, SurgeSummon 2'),
      ...Object.fromEntries(CHALLENGE_DECKS.map((d) => [d.name, d.cards])),
    };
    const N = +(process.env.SHUFFLES ?? 20), T = +(process.env.TURNS ?? 3), budget = +(process.env.BUDGET ?? 3000);
    const lines: string[] = [];
    for (const [name, deck] of Object.entries(decks)) {
      const byTurn = Array(T + 1).fill(0);
      const t2 = [0, 0]; // turn-2-or-sooner wins going first / second
      const t0 = Date.now();
      for (let k = 0; k < N; k++) {
        const opp = process.env.VS ? CHALLENGE_DECKS[k % CHALLENGE_DECKS.length].cards : undefined;
        const w = await goldfish(deck, 777 + (k + N * +(process.env.SEEDOFF ?? 0)) * 13, (k & 1) as PlayerId, T, budget, opp);
        byTurn[w ?? 0]++;
        if (w !== null && w <= 2) t2[k & 1]++;
        if (process.env.SHOW && w !== null && w <= +process.env.SHOW && lastWin) fs.writeFileSync(`scripts/out/combo-log-${name.replace(/\W+/g, '_')}.txt`, lastWin.s.log.join('\n'));
      }
      let cum = 0;
      const cols = byTurn.slice(1).map((n, i) => { cum += n; return `T${i + 1}: ${Math.round((cum / N) * 100)}%`; });
      lines.push(`${name.padEnd(28)} ${cols.join('  ')}   by T2 going first ${Math.round((t2[0] / Math.ceil(N / 2)) * 100)}%, second ${Math.round((t2[1] / Math.floor(N / 2)) * 100)}%   (${((Date.now() - t0) / N / 1000).toFixed(1)}s/game)`);
      console.log(lines[lines.length - 1]);
    }
    fs.mkdirSync('scripts/out', { recursive: true });
    fs.writeFileSync(`scripts/out/combo${process.env.TAG ? '-' + process.env.TAG : ''}.txt`, lines.join('\n') + '\n');
  }, 7_200_000);
});
