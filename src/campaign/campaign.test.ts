import { describe, expect, it } from 'vitest';
import { getCard } from '../game/cards';
import { CHAMPION_PACKS, CHAMPION_POINTS, Campaign, DECK_SIZE, DRAFT_TOTAL, PACK_SETS, PACK_SIZE, RARES, RARE_CHANCE, SPELL_SLOTS, START_SOUL, autoBuild, isRareCard, openPrizePack, setRares } from './campaign';
import { Rng } from './rng';
import { BODY_SIZE, WILD_REGIONS, bindCost, creatureDeck, isAvatar, regionCreatures } from './regions';
import { schoolSpells } from './scenarios';
import { ENTRY_SCENE, type Exit, WORLD, WORLD_REGIONS, sceneId } from './world';

describe('draft', () => {
  it('packs: a rare slot that holds a rare about 25% of the time, its spell slots, the rest husks, duplicates allowed', () => {
    const c = Campaign.create({ players: 4, seed: 1 });
    let rares = 0, dupes = 0;
    const N = 2000;
    for (let i = 0; i < N; i++) {
      const pack = c.makePack();
      expect(pack.length).toBe(PACK_SIZE);
      expect(pack.every((id) => getCard(id).region === 'Basics')).toBe(true);
      expect(pack.filter((id) => getCard(id).type === 'spell').length).toBe(SPELL_SLOTS);
      const r = pack.filter((id) => RARES.includes(id)).length;
      expect(r).toBeLessThanOrEqual(1);
      rares += r;
      if (new Set(pack).size < pack.length) dupes++;
    }
    expect(rares / N).toBeGreaterThan(RARE_CHANCE - 0.04);
    expect(rares / N).toBeLessThan(RARE_CHANCE + 0.04);
    expect(dupes).toBeGreaterThan(0);
    // Two games get different packs.
    expect(Campaign.create({ players: 4, seed: 2 }).makePack()).not.toEqual(Campaign.create({ players: 4, seed: 3 }).makePack());
  });
  it('every player ends the draft with 3 packs worth of cards', () => {
    const c = Campaign.create({ players: 6, seed: 2 });
    while (c.s.phase === 'draft') c.draftPick(0);
    expect(c.s.players.every((p) => p.deck.length === DRAFT_TOTAL)).toBe(true);
    expect(c.s.phase).toBe('build');
    expect(c.s.players.filter((p) => !p.human).every((p) => p.build.length === DECK_SIZE)).toBe(true);
    c.finishBuild();
    expect(c.s.phase).toBe('build'); // can't start with an unbuilt deck
    expect(c.setBuild(0, ['Ogre', 'Ogre', 'Ogre', 'Ogre'].filter((id) => !c.human.deck.includes(id)).concat(['NotACard']))).toBe(false);
    expect(c.setBuild(0, autoBuild(c.human.deck))).toBe(true);
    c.finishBuild();
    expect(c.s.phase).toBe('region');
    expect(c.human.soul).toBe(START_SOUL);
  });
});

describe('regions', () => {
  it('husk decks have 10 cards, the husk itself and at most 3 copies', () => {
    const rng = new Rng(3);
    for (const r of WILD_REGIONS) for (const c of regionCreatures(r)) {
      const d = creatureDeck(c.id, rng);
      expect(d.length, c.id).toBe(10);
      expect(d).toContain(c.id);
      for (const id of d) expect(d.filter((x) => x === id).length).toBeLessThanOrEqual(3);
      // (How each tier builds around the husk's plan is tested in tiers.test.ts.)
    }
  });
  it('every wild husk has a body size for its sprite', () => {
    for (const r of [...WILD_REGIONS, 'Basics' as const]) for (const c of regionCreatures(r)) expect(BODY_SIZE[c.id], c.id).toBeTruthy();
  });
  it('binding costs follow measured power: mostly cheap, and never more than 10', () => {
    const all = WILD_REGIONS.flatMap((r) => regionCreatures(r));
    const costs = all.filter((c) => !c.legendary).map((c) => bindCost(c));
    for (const c of all.filter((x) => x.legendary)) expect(bindCost(c), c.id).toBe(10); // Legendaries always cost the most
    expect(Math.max(...costs)).toBeLessThanOrEqual(10);
    expect(costs.filter((x) => x > 8).length).toBeLessThanOrEqual(6); // only a handful are dear
    expect(costs.reduce((a, b) => a + b, 0) / costs.length).toBeLessThan(5);
    // Stronger measured power never binds cheaper than a clearly weaker card of the same printed Power.
    expect(bindCost(getCard('Wendigo'))).toBeGreaterThan(bindCost(getCard('Bludwurm')));
    expect(bindCost(getCard('GiantSpider'))).toBeLessThan(bindCost(getCard('GreenDragon')));
  });
});

describe('world', () => {
  it('has 15 scenes per region, every exit leads back, and the regions connect', () => {
    for (const r of WORLD_REGIONS) expect(Object.values(WORLD).filter((x) => x.region === r).length).toBe(15);
    const back: Record<Exit, Exit> = { left: 'right', right: 'left', up: 'down', down: 'up' };
    for (const sc of Object.values(WORLD)) {
      expect(sc.exits.left && sc.exits.right, sc.id).toBeTruthy();
      for (const [exit, to] of Object.entries(sc.exits) as [Exit, string][]) expect(WORLD[to].exits[back[exit]], `${sc.id} ${exit}`).toBe(sc.id);
    }
    // Every scene can reach every other scene.
    const seen = new Set([sceneId('Vast', 0)]);
    const q = [...seen];
    while (q.length) for (const to of Object.values(WORLD[q.pop()!].exits)) if (!seen.has(to!)) { seen.add(to!); q.push(to!); }
    expect(seen.size).toBe(60);
    // Each tier's two ends lead into another region (the ring at tier 1, across the island at tiers 2 and 3).
    expect(Object.values(WORLD).filter((x) => Object.values(x.exits).some((to) => WORLD[to!].region !== x.region)).length).toBe(24);
    for (const x of Object.values(WORLD)) for (const [e, to] of Object.entries(x.exits)) {
      if (e === 'left' || e === 'right') expect(WORLD[to!].tier, `${x.id} ${e}`).toBe(x.tier); // sideways stays on the tier
      else expect(WORLD[to!].tier - x.tier, `${x.id} ${e}`).toBe(e === 'up' ? 1 : -1);
    }
    // Every summit can be reached.
    for (const r of WORLD_REGIONS) expect(seen.has(sceneId(r, 13))).toBe(true);
  });
});

describe('run', () => {
  const ready = (seed: number) => {
    const c = Campaign.create({ players: 4, seed });
    while (c.s.phase === 'draft') c.draftPick(0);
    c.setBuild(0, autoBuild(c.human.deck));
    c.finishBuild();
    c.chooseRegion(0, 'DarkForest');
    return c;
  };
  it('pathways and binding spend soul energy until the soul returns', () => {
    const c = ready(4);
    const p = c.human;
    expect(c.s.phase).toBe('explore');
    expect(c.here(p).creatures.length).toBeGreaterThanOrEqual(1);
    expect(c.here(p).creatures.length).toBeLessThanOrEqual(3);
    c.travel(0, 'right');
    expect(p.soul).toBe(START_SOUL - 1);
    expect(p.run!.scene).toBe(sceneId('DarkForest', ENTRY_SCENE + 1));
    // Win a battle for a husk's card: it is bound for free.
    const here = c.here(p);
    const e = c.encounter('GiantCrab');
    here.creatures.push(e);
    const deckBefore = p.deck.length, soulBefore = p.soul;
    expect(c.startBattle(0, e.key)).not.toBeNull();
    c.endBattle(0, e.key, true);
    expect(e.bound).toBe(true);
    expect(p.soul).toBe(soulBefore);
    expect(p.deck.length).toBe(deckBefore + 1);
    c.returnHome(0);
    expect(c.s.phase).toBe('prep'); // home: deck building before the duels
  });

  it('battles: free; a win binds the husk, a loss or a draw sends it away', () => {
    const c = ready(9);
    const p = c.human;
    p.soul = 10;
    const here = c.here(p);
    const lose = c.encounter('ForestDrake'), win = c.encounter('GreenDragon');
    here.creatures.push(lose, win);
    const deck = p.deck.length;
    // A loss costs no soul, but the husk leaves: it can be neither battled nor bound again.
    c.startBattle(0, lose.key);
    c.endBattle(0, lose.key, false);
    expect(p.soul).toBe(10);
    expect(here.creatures.some((x) => x.key === lose.key)).toBe(false);
    expect(c.startBattle(0, lose.key)).toBeNull();
    expect(c.bind(0, lose.key)).toBe(false);
    // A win binds it for free.
    const soul = p.soul;
    c.startBattle(0, win.key);
    c.endBattle(0, win.key, true);
    expect(win.bound).toBe(true);
    expect(p.soul).toBe(soul);
    expect(p.deck.length).toBe(deck + 1);
    expect(c.startBattle(0, win.key)).toBeNull();
  });
  it('Field Deck lets a player edit their deck while exploring', () => {
    const c = ready(12);
    const p = c.human;
    expect(c.s.phase).toBe('explore');
    expect(c.canBuild(0)).toBe(false);
    p.skill = 1;
    expect(c.learn(0, 'fieldDeck')).toBe(true);
    expect(c.canBuild(0)).toBe(true);
    expect(c.setBuild(0, p.deck.slice(0, 20))).toBe(true);
  });
  it('a husk fights with the same deck it shows to Husk Sight', () => {
    const c = ready(11);
    const e = c.encounter('ShadowBoar');
    c.here(c.human).creatures.push(e);
    const seen = c.wildDeck(0, e.key);
    expect(seen?.length).toBe(10);
    expect(c.startBattle(0, e.key)!.deck).toEqual(seen);
  });

  it('scenarios: shrines teach spells, trials need the right school, champions risk a husk', () => {
    const c = ready(6);
    const p = c.human;
    const here = c.here(p);
    p.soul = 10;
    here.scenarios = [{ id: 'MushroomRing', done: false }, { id: 'WebbedShrine', done: false }, { id: 'SpiderNest', done: false }];
    // Shrine: pay 2, then choose a spell.
    c.engage(0, 0);
    expect(p.soul).toBe(8);
    const pend = p.run!.pending[0];
    expect(pend.kind).toBe('spellChoice');
    const pick = (pend as { options: string[] }).options[0];
    c.pickSpell(0, pick);
    expect(p.deck).toContain(pick);
    expect(p.run!.pending.length).toBe(0);
    // Trial needs a fire spell.
    p.deck = p.deck.filter((id) => !schoolSpells('fire').includes(id));
    expect(c.canEngage(0, 1, { spell: 'Swiftness' })).toMatch(/fire/);
    p.deck.push('FireBlast');
    const skill = p.skill;
    expect(c.engage(0, 1, { spell: 'FireBlast' })?.won).toBe(true);
    expect(p.deck).toContain('FireBlast'); // the spell isn't used up
    while (p.run!.pending.length) c.pickSpell(0, (p.run!.pending[0] as { options: string[] }).options[0]);
    expect(p.skill).toBe(skill);
    // Champion: a 0-power creature always loses and is gone from the deck.
    p.deck.push('FaeFairy');
    const fairies = p.deck.filter((x) => x === 'FaeFairy').length;
    const res = c.engage(0, 2, { creature: 'FaeFairy' })!;
    expect(res.won).toBe(false);
    expect(res.revealed).toBeTruthy();
    expect(p.deck.filter((x) => x === 'FaeFairy').length).toBe(fairies - 1);
  });

  it('debuffs: Weary makes pathways cost more; Drained shortens the next run', () => {
    const c = ready(7);
    const p = c.human;
    const res = { text: '', lines: [] };
    c.apply(p, { kind: 'debuff', debuff: 'weary' }, res);
    expect(c.travelCost(p)).toBe(2);
    c.apply(p, { kind: 'debuff', debuff: 'drained' }, res);
    c.returnHome(0);
    c.startRound();
    expect(p.soul).toBe(START_SOUL - 2);
  });
});

describe('pairing', () => {
  it('finds a bye and pairing with no rematch whenever there is one', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const c = Campaign.create({ players: 5, seed });
      // 0 has met everyone, and 1-2 and 3-4 have met: only a bye for 0 leaves a rematch-free pairing (1-3 and 2-4, or 1-4 and 2-3).
      const meet = (a: number, b: number) => { c.player(a).faced.push(b); c.player(b).faced.push(a); };
      meet(0, 1); meet(0, 2); meet(0, 3); meet(0, 4); meet(1, 2); meet(3, 4);
      const duels = c.pair([0, 1, 2, 3, 4], true);
      const rematches = duels.filter((d) => d.b !== null && c.player(d.a).faced.includes(d.b)).length;
      expect(rematches).toBe(0);
      expect(duels.find((d) => d.b === null)?.a).toBe(0);
    }
  });
});

describe('whole game', () => {
  it('plays to a champion with bots in every other seat', async () => {
    const c = Campaign.create({ players: 5, seed: 5 });
    while (c.s.phase === 'draft') c.draftPick(0);
    c.setBuild(0, autoBuild(c.human.deck));
    c.finishBuild();
    for (let guard = 0; guard < 30 && c.s.phase !== 'over' && c.s.phase !== 'reward'; guard++) {
      expect(c.s.phase).toBe('region');
      c.chooseRegion(0, 'Vast');
      c.returnHome(0);
      expect(c.s.phase).toBe('prep');
      await c.runBots();
      expect(c.s.phase).toBe('prep'); // the bots are back, but you haven't finished your deck yet
      c.finishBuild();
      expect(c.s.phase).toBe('duels');
      for (const p of c.s.players) if (!p.human) expect(p.run?.done).toBe(true);
      const mine = c.humanDuel(c.s.duels);
      if (mine) c.recordHumanDuel(c.s.duels, await c.simulateDuel(mine.a, mine.b!));
      await c.simulateDuels(c.s.duels);
      c.finishDuels();
      while (c.s.phase === 'prep' || c.s.phase === 'finals') {
        if (c.s.phase === 'prep') { c.finishBuild(); continue; } // deck building before each standoff round
        const m = c.humanDuel(c.s.bracket);
        if (m) c.recordHumanDuel(c.s.bracket, await c.simulateDuel(m.a, m.b!));
        await c.simulateDuels(c.s.bracket);
        c.finishBracketRound();
      }
    }
    expect(c.s.champion).not.toBeNull();
    expect(c.player(c.s.champion!).champ).toBeGreaterThanOrEqual(CHAMPION_POINTS);
    // Nobody faces the same opponent in two duels running. (Avoiding every rematch while new opponents remain can't
    // be promised one round at a time: byes can leave only rematches open. The pairing unit test covers that part.)
    for (const p of c.s.players) for (let k = 1; k < p.faced.length; k++) expect(p.faced[k]).not.toBe(p.faced[k - 1]);
  }, 120000);
});

describe('prize packs', () => {
  it('3 cards: a husk first, a spell half the time second and a quarter of the time third, a 2.5% rare in any slot, all from the set', () => {
    const rng = new Rng(21);
    for (const set of PACK_SETS) {
      let spell2 = 0, spell3 = 0, rares = 0, slots = 0;
      const N = 4000;
      for (let k = 0; k < N; k++) {
        const pack = openPrizePack(set, rng);
        expect(pack.cards.length).toBe(3);
        expect(pack.cards.every((id) => getCard(id).region === set)).toBe(true);
        expect(getCard(pack.cards[0]).type).toBe('creature');
        if (getCard(pack.cards[1]).type === 'spell') spell2++;
        if (getCard(pack.cards[2]).type === 'spell') spell3++;
        rares += pack.cards.filter((id) => setRares(set).includes(id)).length;
        slots += 3;
        for (const k2 of pack.rares) expect(setRares(set)).toContain(pack.cards[k2]);
      }
      expect(spell2 / N, set).toBeGreaterThan(0.44);
      expect(spell2 / N, set).toBeLessThan(0.53);
      expect(spell3 / N, set).toBeGreaterThan(0.2);
      expect(spell3 / N, set).toBeLessThan(0.29);
      expect(rares / slots, set).toBeGreaterThan(0.015);
      expect(rares / slots, set).toBeLessThan(0.035);
    }
  });

  it('the Champion opens 3 packs, everyone else one per champion point', () => {
    const c = Campaign.create({ players: 4, seed: 31 });
    while (c.s.phase === 'draft') c.draftPick(0);
    c.human.champ = 1;
    c.player(2).champ = 3;
    c.crown(2);
    expect(c.s.phase).toBe('reward');
    expect(c.s.prizes!.left).toBe(1);
    const pack = c.openPrize('Vast')!;
    expect(pack.cards.length).toBe(3);
    expect(c.s.prizes!.left).toBe(0);
    expect(c.openPrize('Vast')).toBeNull();
    c.finishPrizes();
    expect(c.s.phase).toBe('over');
    expect(c.s.log.filter((l) => / opens /.test(l)).length).toBe(3); // the bot Champion's 3 packs
    const d = Campaign.create({ players: 4, seed: 32 });
    while (d.s.phase === 'draft') d.draftPick(0);
    d.human.champ = 3;
    d.crown(0);
    expect(d.s.prizes!.left).toBe(CHAMPION_PACKS);
  });
});

describe('rares', () => {
  it('each region has its avatar and its dragon as rares', () => {
    const names = (set: Parameters<typeof setRares>[0]) => setRares(set).map((id) => getCard(id).name).sort();
    expect(names('Bloodflats')).toEqual(['Grief', 'Undead Dragon']);
    expect(names('DarkForest')).toEqual(['Fear', 'Mossback Dragon']);
    expect(names('Peaks')).toEqual(['Loneliness', 'Primeval Dragon']);
    expect(names('Vast')).toEqual(['Coral Dragon', 'Dread', 'Island Tortoise']);
  });
});

describe('skill tree', () => {
  const ready = (seed: number) => {
    const c = Campaign.create({ players: 4, seed });
    while (c.s.phase === 'draft') c.draftPick(0);
    c.setBuild(0, autoBuild(c.human.deck));
    c.finishBuild();
    return c;
  };
  it('Wellspring tiers need the one before and give +2, +3, +5 soul energy per run (not stacked)', () => {
    const c = ready(41);
    const p = c.human;
    p.skill = 7;
    expect(c.learn(0, 'well2')).toBe(false); // tier 1 first
    expect(c.learn(0, 'well1')).toBe(true);
    c.chooseRegion(0, 'Vast'); c.returnHome(0); c.startRound();
    expect(p.soul).toBe(START_SOUL + 2);
    expect(c.learn(0, 'well2')).toBe(true);
    c.chooseRegion(0, 'Vast'); c.returnHome(0); c.startRound();
    expect(p.soul).toBe(START_SOUL + 3);
    expect(c.learn(0, 'well3')).toBe(true);
    expect(p.skill).toBe(0); // 1 + 2 + 4
    c.chooseRegion(0, 'Vast'); c.returnHome(0); c.startRound();
    expect(p.soul).toBe(START_SOUL + 5);
  });
  it('Binder tiers cost 2, 3, 5 and take 1, 2, 3 off every binding (never below 1)', () => {
    const c = ready(44);
    const p = c.human;
    p.skill = 10;
    c.chooseRegion(0, 'Vast');
    const drake = c.encounter('GreenDragon'), crab = c.encounter('GiantCrab');
    c.here(p).creatures.push(drake, crab);
    expect(c.learn(0, 'bind1')).toBe(true);
    expect(c.costNow(0, drake)).toBe(drake.cost - 1);
    expect(c.learn(0, 'bind2')).toBe(true);
    expect(c.costNow(0, drake)).toBe(drake.cost - 2);
    expect(c.learn(0, 'bind3')).toBe(true);
    expect(p.skill).toBe(0);
    expect(c.costNow(0, drake)).toBe(drake.cost - 3);
    expect(c.costNow(0, crab)).toBe(Math.max(1, crab.cost - 3));
  });
  it('a won battle gives 1 empowerment; a lost champion match gives 5', () => {
    const c = ready(45);
    const p = c.human;
    c.chooseRegion(0, 'Vast');
    const crab = c.encounter('GiantCrab');
    c.here(p).creatures.push(crab);
    const before = p.skill;
    c.startBattle(0, crab.key); c.endBattle(0, crab.key, true);
    expect(p.skill).toBe(before + 1);
    const loser = c.human, winner = c.player(3); // a bot loser would spend it on skills as the next round starts
    const lb = loser.skill, wb = winner.skill;
    c.s.duels = [{ a: winner.seat, b: loser.seat, winner: winner.seat, human: true }];
    c.finishDuels();
    expect(loser.skill).toBe(lb + 5);
    expect(winner.skill).toBe(wb);
  });
  it('conjuring a copy costs empowerment equal to the copies owned', () => {
    const c = ready(46);
    const p = c.human;
    const id = p.deck.find((x) => !isRareCard(x))!; // a non-rare: 1 empowerment per copy owned
    const owned = p.deck.filter((x) => x === id).length;
    p.skill = owned;
    expect(c.conjure(0, id)).toBe(true);
    expect(p.deck.filter((x) => x === id).length).toBe(owned + 1);
    expect(p.skill).toBe(0);
    expect(c.conjure(0, id)).toBe(false); // now costs owned + 1
    expect(c.conjure(0, 'NotACardYouOwn')).toBe(false);
  });
  it('Traveler, War Binding and Lucky', () => {
    const c = ready(47);
    const p = c.human;
    p.skill = 10;
    for (const id of ['traveler', 'warbinding', 'lucky'] as const) expect(c.learn(0, id)).toBe(true);
    c.chooseRegion(0, 'Vast');
    // Traveler: a new area costs 1 less but never less than 1; going back somewhere already visited is free.
    p.soul = 20;
    expect(c.travelCost(p, 'right')).toBe(1); // new area, tier 1: 1 - 1, but at least 1
    expect(c.travel(0, 'right')).toBe(true);
    expect(c.travelCost(p, 'left')).toBe(0); // back where it started
    c.apply(p, { kind: 'debuff', debuff: 'weary' }, { text: '', lines: [] });
    expect(c.travelCost(p, 'right')).toBe(1); // new area, Weary: 1 + 1 - 1
    expect(c.travelCost(p, 'left')).toBe(0); // still free to go back
    p.soul = 10;
    // Lucky: a 50% gamble wins about 75% of the time.
    let wins = 0;
    for (let i = 0; i < 2000; i++) if ((c as unknown as { lucky: (p: unknown, x: number) => boolean }).lucky(p, 0.5)) wins++;
    expect(wins / 2000).toBeGreaterThan(0.7);
    expect(wins / 2000).toBeLessThan(0.8);
  });
  it('games saved under the old tree get their empowerment back', () => {
    const c = ready(48);
    const s = JSON.parse(JSON.stringify(c.s));
    Object.assign(s.players[0], { skills: ['seek1', 'bind2'], skill: 1, skillsV2: undefined });
    const old = new Campaign(s);
    expect(old.human.skills).toEqual([]);
    expect(old.human.skill).toBe(1 + 1 + 2);
  });
  it('bots spend their empowerments: playsets of their theme first, then the cheapest skills', () => {
    const c = ready(43);
    const bot = c.player(1);
    expect(bot.theme).toBeTruthy();
    bot.skill = 3;
    const before = bot.deck.length;
    c.chooseRegion(0, 'Vast'); c.returnHome(0); c.startRound();
    // Whatever it spent went on copies (1 each) or skills; a point it can't use yet is kept.
    expect(bot.skill).toBeLessThan(3);
    const conjured = bot.deck.length - before;
    const learned = (bot.skills ?? []).reduce((a, id) => a + ({ well1: 1, well2: 2, well3: 4, bind1: 2 } as Record<string, number>)[id], 0);
    expect(conjured + learned).toBe(3 - bot.skill);
  });
  it('bots conjure for 1 empowerment a copy, up to 3 copies', () => {
    const c = ready(44);
    const bot = c.player(1);
    const id = bot.deck[0];
    bot.deck = bot.deck.filter((x) => x !== id).concat(id);
    bot.skill = 5;
    expect(c.conjure(1, id)).toBe(true);
    expect(c.conjure(1, id)).toBe(true);
    expect(c.conjure(1, id)).toBe(false); // three copies is the most
    expect(bot.skill).toBe(3);
  });
});
