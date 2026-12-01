// Prints a sample creature deck for each archetype (scripts/out/creature-decks.txt).  SHOW=1 npx vitest run src/bench/show
import fs from 'fs';
import { describe, it } from 'vitest';
import { Rng } from '../campaign/rng';
import { WILD_REGIONS, archetypeOf, creatureDeck, regionCreatures } from '../campaign/regions';
import { getCard } from '../game/cards';

describe.skipIf(!process.env.SHOW)('creature decks', () => {
  it('prints them', () => {
    const rng = new Rng(5);
    const lines: string[] = [];
    for (const r of WILD_REGIONS) for (const c of regionCreatures(r)) {
      const d = creatureDeck(c.id, rng);
      const counts = new Map<string, number>();
      for (const id of d) counts.set(id, (counts.get(id) ?? 0) + 1);
      lines.push(`${c.name} [${archetypeOf(c)}]: ${[...counts].map(([id, n]) => `${n}x ${getCard(id).name}${getCard(id).type === 'spell' ? '*' : ''}`).join(', ')}`);
    }
    fs.writeFileSync('scripts/out/creature-decks.txt', lines.join('\n') + '\n');
  });
});
