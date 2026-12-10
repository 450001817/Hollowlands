import { describe, expect, it } from 'vitest';

import { getCard } from '../game/cards';
import { Campaign, autoBuild } from './campaign';
import { isApex, rollCreatures } from './regions';
import { rarityOf } from '../game/power';
import { Rng } from './rng';
import { WORLD, sceneId } from './world';

const ready = (seed: number) => {
  const c = Campaign.create({ players: 4, seed });
  while (c.s.phase === 'draft') c.draftPick(0);
  c.setBuild(0, autoBuild(c.human.deck));
  c.finishBuild();
  c.chooseRegion(0, 'Peaks');
  return c;
};

describe('tiers', () => {
  it('climbing costs 2, and every move costs 1 more per tier above the outer ring', () => {
    const c = ready(61);
    const p = c.human, run = p.run!;
    run.scene = sceneId('Peaks', 2); // tier 1, with a path up
    expect(c.travelCost(p, 'left')).toBe(1);
    expect(c.travelCost(p, 'up')).toBe(2);
    p.soul = 20;
    expect(c.travel(0, 'up')).toBe(true);
    expect(c.scene(p).tier).toBe(2);
    expect(p.soul).toBe(18);
    expect(c.travelCost(p, 'right')).toBe(2);
    expect(c.travelCost(p, 'up')).toBe(3);
    expect(c.travelCost(p, 'down')).toBe(2);
    expect(c.travel(0, 'up')).toBe(true);
    expect(c.scene(p).tier).toBe(3);
    expect(p.soul).toBe(15);
    expect(c.travelCost(p, 'right')).toBe(3);
  });
  it('dragons and demons are only common on the summit', () => {
    const share = (tier: 1 | 2 | 3) => {
      const rng = new Rng(7);
      let apex = 0, all = 0;
      for (let i = 0; i < 4000; i++) for (const id of rollCreatures('Peaks', rng, new Map(), tier)) { all++; if (isApex(getCard(id))) apex++; }
      return apex / all;
    };
    const [t1, t2, t3] = [share(1), share(2), share(3)];
    expect(t1).toBeLessThan(0.02);
    expect(t2).toBeGreaterThan(t1);
    expect(t3).toBeGreaterThan(0.25);
  });
  it('the summit scenes are tier 3 and runs start on the outer ring', () => {
    expect(WORLD[sceneId('Vast', 13)].tier).toBe(3);
    expect(WORLD[sceneId('Vast', 9)].tier).toBe(2);
    const c = ready(62);
    expect(c.scene(c.human).tier).toBe(1);
  });
});

describe('running out of soul energy', () => {
  it('ends the run but waits in the scene until the recall is acknowledged', () => {
    const c = ready(63);
    const p = c.human;
    p.soul = 1;
    const crab = c.encounter('GiantCrab');
    c.here(p).creatures.push(crab);
    crab.cost = 1;
    expect(c.bind(0, crab.key)).toBe(true); // spends its last soul
    expect(p.run!.done).toBe(true);
    expect(c.s.phase).toBe('explore'); // the result is shown first
    expect(c.travel(0, 'left')).toBe(false); // nothing more can be done
    c.recall(0);
    expect(c.s.phase).toBe('prep'); // home: deck building before the duels
  });
  it('returning early by choice goes straight back', () => {
    const c = ready(64);
    c.returnHome(0);
    expect(c.s.phase).toBe('prep'); // home: deck building before the duels
  });
});

describe('conjuring rares', () => {
  it('a rare costs 3 per copy owned (2nd copy 3, 3rd 6); others 1 per copy', () => {
    const c = ready(65);
    const p = c.human;
    p.deck.push('GoblinLord'); // a rare (the Acropolis's five), one copy owned
    const rare = p.deck.filter((x) => x === 'GoblinLord').length;
    p.skill = 3 * rare;
    expect(c.conjure(0, 'GoblinLord')).toBe(true);
    expect(p.skill).toBe(0);
    p.skill = 3 * (rare + 1) - 1;
    expect(c.conjure(0, 'GoblinLord')).toBe(false); // the next one costs 3 × copies owned
    p.skill = 3 * (rare + 1);
    expect(c.conjure(0, 'GoblinLord')).toBe(true);
    // A common still costs 1 per copy.
    const common = p.deck.find((x) => x !== 'GoblinLord' && !['Basilisk', 'Djinn', 'FaeMatron', 'Wrath'].includes(x) && !/Dragon/.test(x))!;
    const n = p.deck.filter((x) => x === common).length;
    p.skill = n;
    expect(c.conjure(0, common)).toBe(true);
  });
});

describe('bounties', () => {
  it('each run posts a bounty on one of the region\'s husks; beating it pays +2 empowerment once', () => {
    const c = ready(66);
    const p = c.human;
    const bounty = p.run!.bounty!;
    expect(bounty).toBeTruthy();
    const e = c.encounter(bounty), e2 = c.encounter(bounty);
    c.here(p).creatures.push(e, e2);
    const before = p.skill;
    c.startBattle(0, e.key); c.endBattle(0, e.key, true);
    expect(p.skill).toBe(before + 1 + 2); // the battle's +1 and the bounty's +2
    c.startBattle(0, e2.key); c.endBattle(0, e2.key, true);
    expect(p.skill).toBe(before + 3 + 1); // claimed only once
  });
});

describe('where husks come from', () => {
  it('only from their home region (or the Acropolis, whose husks wander everywhere), plus either region in border scenes', () => {
    const c = ready(77);
    const p = c.human, run = p.run!;
    const strays: string[] = [];
    const mixed = new Set<string>();
    for (const sc of Object.values(WORLD)) {
      const allowed = new Set([sc.region, 'Basics', sc.borderLeft, sc.borderRight].filter(Boolean));
      for (let k = 0; k < 40; k++) {
        delete run.scenes[sc.id];
        run.scene = sc.id;
        c.visit(p);
        for (const e of run.scenes[sc.id].creatures) {
          const r = getCard(e.cardId).region;
          if (!allowed.has(r as never)) strays.push(`${sc.id} (tier ${sc.tier}): ${e.cardId} from ${r}`);
          if (r !== sc.region && r !== 'Basics') mixed.add(sc.id);
        }
      }
    }
    expect(strays.slice(0, 5)).toEqual([]);
    // Every border scene shows visitors from over the border at least sometimes; nothing else ever does.
    const borders = Object.values(WORLD).filter((s) => s.borderLeft || s.borderRight).map((s) => s.id).sort();
    expect([...mixed].sort()).toEqual(borders);
  });
  it('tier 3: only its last scene (painted as a border) borders another region', () => {
    for (const r of ['Bloodflats', 'DarkForest', 'Peaks', 'Vast'] as const) {
      expect([12, 13, 14].map((i) => !!(WORLD[sceneId(r, i)].borderLeft || WORLD[sceneId(r, i)].borderRight))).toEqual([false, false, true]);
    }
  });
});

describe('Acropolis husks', () => {
  it('wander every region, thinning out with each tier; only their rares reach the summit, and rarely', () => {
    const rng = new Rng(5);
    for (const region of ['Bloodflats', 'DarkForest', 'Peaks', 'Vast'] as const) {
      const share = (tier: 1 | 2 | 3) => {
        let acro = 0, all = 0, nonRare = 0;
        for (let i = 0; i < 4000; i++) for (const id of rollCreatures(region, rng, new Map(), tier)) {
          all++;
          if (getCard(id).region === 'Basics') { acro++; if (rarityOf(id) !== 'rare') nonRare++; }
        }
        return { share: acro / all, nonRare };
      };
      const [t1, t2, t3] = [share(1), share(2), share(3)];
      expect(t1.share).toBeGreaterThan(0.1);
      expect(t1.share).toBeLessThan(0.35);
      expect(t2.share).toBeLessThan(t1.share / 3);
      expect(t2.share).toBeGreaterThan(0);
      expect(t3.nonRare).toBe(0);
      expect(t3.share).toBeGreaterThan(0);
      expect(t3.share).toBeLessThan(0.06);
    }
  });
});

describe('Acropolis husks in battle', () => {
  it('each builds a full deck to fight with', async () => {
    const { creatureDeck, regionCreatures } = await import('./regions');
    for (const c of regionCreatures('Basics')) {
      const deck = creatureDeck(c.id, new Rng(3));
      expect(deck.length, c.id).toBeGreaterThanOrEqual(8);
      expect(deck.every((id) => !!getCard(id)), c.id).toBe(true);
    }
  });
});

describe('wild husk decks by tier', () => {
  it('tier 1 is thematic, tier 2 focused on the husk\'s plan, tier 3 free to use any region; all keep the husk', async () => {
    const { T1_MAX_SPELLS, WILD_DECK_SIZE, WILD_REGIONS, bossCopies, creatureDeck, onPlan, planFloor, regionCreatures } = await import('./regions');
    const { copyLimit } = await import('../game/decks');
    const bosses = [...new Set([...WILD_REGIONS, 'Basics' as const].flatMap((r) => regionCreatures(r)))];
    for (const boss of bosses) {
      for (const tier of [1, 2, 3] as const) {
        const deck = creatureDeck(boss.id, new Rng(5), tier);
        const at = `${boss.id} tier ${tier}`;
        expect(deck.length, at).toBe(WILD_DECK_SIZE);
        const own = deck.filter((x) => x === boss.id).length;
        if (tier === 1) { expect(own, at).toBeGreaterThanOrEqual(1); expect(own, at).toBeLessThanOrEqual(bossCopies(boss)); }
        else expect(own, at).toBe(bossCopies(boss));
        for (const id of new Set(deck)) {
          const c = getCard(id);
          expect(deck.filter((x) => x === id).length, `${at}: ${id}`).toBeLessThanOrEqual(copyLimit(c));
          if (id !== boss.id) expect(c.legendary, `${at}: ${id}`).toBeFalsy();
          if (tier < 3) expect([boss.region, 'Basics'], `${at}: ${id}`).toContain(c.region);
        }
        const others = deck.filter((x) => x !== boss.id);
        if (tier === 1) {
          expect(others.filter((x) => rarityOf(x) === 'rare'), at).toEqual([]);
          expect(others.filter((x) => getCard(x).type === 'spell' && (getCard(x).cost ?? 0) > 3), at).toEqual([]);
          expect(deck.filter((x) => getCard(x).type === 'spell').length, at).toBeLessThanOrEqual(T1_MAX_SPELLS);
        }
        // Built around the husk's plan: most of a tier 1 or 2 deck serves it.
        if (tier < 3) expect(deck.filter((x) => onPlan(boss, x)).length, at).toBeGreaterThanOrEqual(planFloor(boss, tier));
      }
    }
  });
});
