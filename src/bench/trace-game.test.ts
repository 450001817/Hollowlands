// One bot game, its log printed: TRACE="Deck A|Deck B" SEED=1 npx vitest run src/bench/trace-game
// Deck names come from the challenge decks and scripts/out/candidates.json.
import fs from 'fs';
import { describe, it } from 'vitest';
import { BotAgent, runBotTurn } from '../game/bot';
import { CHALLENGE_DECKS } from '../game/decks';
import { Game } from '../game/engine';

describe.skipIf(!process.env.TRACE)('trace', () => {
  it('plays one game and writes its log', async () => {
    const all: Record<string, string[]> = { ...Object.fromEntries(CHALLENGE_DECKS.map((d) => [d.name, d.cards])), ...JSON.parse(fs.readFileSync('scripts/out/candidates.json', 'utf8')) };
    const [a, b] = process.env.TRACE!.split('|');
    const g = Game.create({ decks: [all[a], all[b]], names: ['A', 'B'], seed: +(process.env.SEED ?? 1), first: 0 }, [new BotAgent(), new BotAgent()]);
    await g.startAction();
    const lines: string[] = [];
    for (let guard = 0; g.s.winner === null && guard < 220; guard++) {
      const p = g.s.active, n = g.s.log.length;
      const me = g.pl(p);
      lines.push(`[${p === 0 ? 'A' : 'B'}] hand: ${me.hand.map((i) => g.def(i).name).join(', ')} | pool: ${me.spells.map((i) => g.def(i).name).join(', ')} | purg: ${me.purgatory.map((i) => g.def(i).name).join(', ')} | souls ${g.availableSouls(p)}`);
      await runBotTurn(g, p, 0, +(process.env.DEPTH ?? 2) as 1 | 2);
      lines.push(...g.s.log.slice(n).map((l) => '   ' + l));
      lines.push('   board: ' + g.s.units.map((u) => `${u.owner ? 'B' : 'A'}:${g.topDef(u).name}@${u.pos.r}${u.pos.c}`).join(' '));
    }
    lines.push(`winner: ${g.s.winner}`);
    fs.writeFileSync('scripts/out/trace.txt', lines.join('\n'));
  });
});
