import { describe, expect, it } from 'vitest';
import { BotAgent, HeuristicAgent, botView, evaluate, runBotTurn } from './bot';
import { CARDS, getCard, isConstructedLegal } from './cards';
import { DECK_SIZE, PRESET_DECKS, copyLimit, validateDeck } from './decks';
import { Game } from './engine';
import type { Agent, PlayerId } from './types';

const bots: [Agent, Agent] = [new BotAgent(), new BotAgent()];

async function playOut(decks: [string[], string[]], seed: number) {
  const g = Game.create({ decks, names: ['P0', 'P1'], seed, first: (seed % 2) as PlayerId }, bots);
  await g.startAction();
  let guard = 0;
  while (g.s.winner === null && guard++ < 200) await runBotTurn(g, g.s.active);
  return g;
}

function randomDeck(rand: () => number) {
  const legal = CARDS.filter(isConstructedLegal).map((c) => c.id);
  const out: string[] = [];
  while (out.length < DECK_SIZE) {
    const id = legal[Math.floor(rand() * legal.length)];
    if (out.filter((x) => x === id).length < Math.min(2, copyLimit(getCard(id)))) out.push(id);
  }
  return out;
}

describe('card pool', () => {
  it('has an image path and stats for every card', () => {
    expect(CARDS.length).toBe(134);
    for (const c of CARDS) {
      expect(c.img).toMatch(/^cards\//);
      if (c.type === 'creature') expect(typeof c.power).toBe('number');
      if (c.type === 'spell') expect(typeof c.cost).toBe('number');
    }
  });
  it('preset decks are legal', () => {
    for (const d of PRESET_DECKS) expect(validateDeck(d.cards), d.name).toEqual([]);
  });
});

describe('rules', () => {
  it('decks are shuffled at the start of the match', () => {
    const deck = [...Array(10).fill('Ogre'), ...Array(10).fill('Drake')];
    const orders = new Set([1, 2, 3, 4].map((seed) => {
      const g = Game.create({ decks: [deck, deck], names: ['A', 'B'], seed, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
      return [...g.hand(0), ...g.pl(0).deck].map((i) => i.cardId).join();
    }));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('Rush passes friendly husks but not enemies', async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 2, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    const put = async (p: 0 | 1, pos: { r: number; c: number }) => {
      await g.run(async () => { const i = g.hand(p)[0]; g.removeFrom(g.hand(p), i); await g.summonCard(p, i, pos); });
      return g.s.units.find((x) => x.pos.r === pos.r && x.pos.c === pos.c)!;
    };
    const runner = await put(0, { r: 2, c: 1 });
    const rush = g.hasKw.bind(g);
    g.hasKw = (u, k) => (u.uid === runner.uid && k === 'rush') || rush(u, k);
    const two = { r: 0, c: 1 };
    expect(g.moveOptions(runner)).toContainEqual(two); // open lane
    const ally = await put(0, { r: 1, c: 1 });
    expect(g.moveOptions(runner)).toContainEqual(two); // jumps a friend
    g.s.units = g.s.units.filter((x) => x !== ally);
    await put(1, { r: 1, c: 1 });
    expect(g.moveOptions(runner)).not.toContainEqual(two); // blocked by an enemy
  });

  it('a husk that walks off the far edge wins the game', async () => {
    const deck = Array(20).fill('Drake');
    const g = Game.create({ decks: [deck, deck], names: ['A', 'B'], seed: 1, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    const inst = g.hand(0)[0];
    await g.run(async () => { g.removeFrom(g.hand(0), inst); await g.summonCard(0, inst, { r: 0, c: 1 }); });
    const u = g.unitsOf(0)[0];
    expect(g.moveOptions(u).some((x) => x.r === -1)).toBe(true);
    const handBefore = g.hand(0).length;
    await g.moveAction(0, u.uid, { r: -1, c: 1 });
    expect(g.pl(0).points).toBe(1);
    expect(g.s.winner).toBe(0); // one crossing wins
    expect(g.unitsOf(0).length).toBe(0);
    expect(g.hand(0).length).toBe(handBefore);
    expect(g.pl(0).purgatory.map((i) => i.cardId)).toEqual(['Drake']); // the scorer goes to Purgatory
  });

  it('damage kills at Power and heals at end of turn', async () => {
    const deck = Array(20).fill('Drake');
    const g = Game.create({ decks: [deck, deck], names: ['A', 'B'], seed: 5, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => { const i = g.hand(0)[0]; g.removeFrom(g.hand(0), i); await g.summonCard(0, i, { r: 2, c: 0 }); });
    const u = g.unitsOf(0)[0];
    await g.run(() => g.damage(u, 3));
    expect(g.alive(u)).toBe(true);
    expect(g.power(u)).toBe(5); // damage doesn't lower Power
    await g.endTurnAction(0);
    expect(u.damage).toBe(0);
    await g.run(() => g.damage(u, 5));
    expect(g.alive(u)).toBe(false);
  });

  it('spells move to the Spell Pool at end of turn and the hand refills to 5', async () => {
    const spells = Array(20).fill('Battle');
    const g = Game.create({ decks: [spells, Array(20).fill('Drake')], names: ['A', 'B'], seed: 6, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.endTurnAction(0);
    expect(g.pl(0).spells.length).toBe(5);
    expect(g.hand(0).length).toBe(0);
    await g.endTurnAction(1);
    expect(g.hand(0).length).toBe(5);
  });

  it('an empty deck stays empty: Purgatory is not shuffled back in', async () => {
    const deck = Array(20).fill('Drake');
    const g = Game.create({ decks: [deck, deck], names: ['A', 'B'], seed: 7, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    g.pl(0).purgatory.push({ iid: 9998, cardId: 'Ogre' }, { iid: 9999, cardId: 'Thrull' });
    await g.run(() => g.draw(0, 16)); // only 15 left in deck
    expect(g.pl(0).hand.length).toBe(20);
    expect(g.pl(0).deck.length).toBe(0);
    expect(g.pl(0).purgatory.length).toBe(2);
    expect(g.pl(0).points + g.pl(1).points).toBe(0);
  });

  it('the lower-power husk dies in battle and its soul lingers', async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('GoblinWarrior')], names: ['A', 'B'], seed: 2, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => {
      const a = g.hand(0)[0]; g.removeFrom(g.hand(0), a); await g.summonCard(0, a, { r: 1, c: 0 });
      const b = g.hand(1)[0]; g.removeFrom(g.hand(1), b); await g.summonCard(1, b, { r: 0, c: 0 });
    });
    const drake = g.unitsOf(0)[0];
    await g.moveAction(0, drake.uid, { r: 0, c: 0 });
    expect(g.unitsOf(1).length).toBe(0);
    expect(g.pl(1).souls.map((i) => i.cardId)).toEqual(['GoblinWarrior']);
    expect(drake.pos).toEqual({ r: 0, c: 0 });
    expect(drake.damage).toBe(2); // it carries the Goblin's 2 combat damage until the end of the turn
  });

  it('combat damage adds to spell damage: a wounded winner dies too', async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('GoblinWarrior')], names: ['A', 'B'], seed: 2, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => {
      const a = g.hand(0)[0]; g.removeFrom(g.hand(0), a); await g.summonCard(0, a, { r: 1, c: 0 });
      const b = g.hand(1)[0]; g.removeFrom(g.hand(1), b); await g.summonCard(1, b, { r: 0, c: 0 });
    });
    const drake = g.unitsOf(0)[0], goblin = g.unitsOf(1)[0];
    expect(g.power(drake)).toBe(5);
    expect(g.power(goblin)).toBe(2);
    await g.run(() => g.damage(drake, 3)); // 3 spell damage + 2 combat damage = 5: enough to kill a 5-Power Drake
    await g.moveAction(0, drake.uid, { r: 0, c: 0 });
    expect(g.unitsOf(0).length).toBe(0);
    expect(g.unitsOf(1).length).toBe(0);
  });

  it('horde stacks add the stack size to power', async () => {
    const g = Game.create({ decks: [Array(20).fill('GoblinWarrior'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 3, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => {
      for (let k = 0; k < 3; k++) { const i = g.hand(0)[0]; g.removeFrom(g.hand(0), i); await g.summonCard(0, i, { r: 2, c: 1 }); }
    });
    const u = g.unitsOf(0)[0];
    expect(u.stack.length).toBe(3);
    expect(g.power(u)).toBe(2 + 3);
  });

  it('allure stops an enemy from moving further away', async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('FaeFairy')], names: ['A', 'B'], seed: 4, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => {
      const a = g.hand(0)[0]; g.removeFrom(g.hand(0), a); await g.summonCard(0, a, { r: 1, c: 1 });
      const b = g.hand(1)[0]; g.removeFrom(g.hand(1), b); await g.summonCard(1, b, { r: 0, c: 1 });
    });
    const drake = g.unitsOf(0)[0];
    const opts = g.moveOptions(drake);
    expect(opts.some((x) => x.r === 2)).toBe(false); // backing away is blocked
    expect(opts.some((x) => x.r === 0 && x.c === 1)).toBe(true); // attacking is fine
  });
});

describe('visual events', () => {
  it('casting records the card, its target and any extra-action banner; simulations record nothing', async () => {
    const g = Game.create({ decks: [Array(20).fill('Swiftness'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 9, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => {
      const d = g.pl(1).deck.pop()!; await g.summonCard(0, d, { r: 2, c: 1 }); // a creature of ours to move
    });
    g.pl(0).souls.push({ iid: 9100, cardId: 'SoulLilly' }); // 6 souls to pay for Swiftness (4)
    const u = g.unitsOf(0)[0];
    const sim = g.clone([new HeuristicAgent(), new HeuristicAgent()]);
    await sim.castAction(0, sim.hand(0)[0].iid, u.uid);
    expect(sim.fx).toEqual([]);
    await g.castAction(0, g.hand(0)[0].iid, u.uid);
    const cast = g.fx.find((f) => f.kind === 'cast');
    expect(cast).toMatchObject({ kind: 'cast', p: 0, cardId: 'Swiftness', targets: [u.uid] });
    expect(g.fx.find((f) => f.kind === 'flash')).toMatchObject({ title: 'Swiftness', text: 'Extra move this turn' });
  });
});

describe('battle stage events', () => {
  it('opens with both cards and announces the real outcome with final Power', async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('GiantCrab')], names: ['A', 'B'], seed: 10, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => {
      const a = g.hand(0)[0]; g.removeFrom(g.hand(0), a); await g.summonCard(0, a, { r: 1, c: 0 });
      const b = g.hand(1)[0]; g.removeFrom(g.hand(1), b); await g.summonCard(1, b, { r: 0, c: 0 });
    });
    const drake = g.unitsOf(0)[0];
    await g.moveAction(0, drake.uid, { r: 0, c: 0 }); // Drake 5 attacks Giant Crab 2 (+4 defending = 6)
    const ev = g.fx.filter((f) => f.kind === 'battle');
    expect(ev.map((f) => f.kind === 'battle' && f.stage)).toEqual(['start', 'resolve']);
    expect(ev[1]).toMatchObject({ att: { cardId: 'Drake', power: 5 }, def: { cardId: 'GiantCrab', power: 6 }, outcome: 'def' });
    // start and resolve share one battle id, so the stage never re-mounts (which would replay the shatter)
    expect(ev[0].kind === 'battle' && ev[1].kind === 'battle' && ev[0].bid === ev[1].bid).toBe(true);
    expect(g.alive(drake)).toBe(false);
    expect(g.fx.some((f) => f.kind === 'death')).toBe(false); // battle deaths shatter on the stage only
  });

  it('records a death on the board when a spell kills a husk', async () => {
    const g = Game.create({ decks: [Array(20).fill('LightningStrike'), Array(20).fill('GoblinWarrior')], names: ['A', 'B'], seed: 11, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => { const b = g.hand(1)[0]; g.removeFrom(g.hand(1), b); await g.summonCard(1, b, { r: 0, c: 2 }); });
    g.pl(0).souls.push({ iid: 9100, cardId: 'Thrull' });
    const gob = g.unitsOf(1)[0];
    await g.castAction(0, g.hand(0)[0].iid, gob.uid);
    expect(g.alive(gob)).toBe(false);
    expect(g.fx.find((f) => f.kind === 'death')).toMatchObject({ cardId: 'GoblinWarrior', pos: { r: 0, c: 2 } });
  });
});

describe('bot vs bot', () => {
  it('plays every preset matchup to completion', async () => {
    let seed = 10;
    for (const a of PRESET_DECKS) for (const b of PRESET_DECKS) {
      const g = await playOut([a.cards, b.cards], seed++);
      expect(g.s.winner, `${a.name} vs ${b.name}`).not.toBeNull();
    }
  }, 120_000);

  it('survives random decks using the whole card pool', async () => {
    let x = 12345;
    const rand = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let k = 0; k < 40; k++) {
      const g = await playOut([randomDeck(rand), randomDeck(rand)], 100 + k);
      expect(g.s.winner).not.toBeNull();
    }
  }, 240_000);
});

describe('Fae spellcraft and Goblin Lord', () => {
  const make = (deck0: string[], deck1: string[] = Array(20).fill('Drake')) =>
    Game.create({ decks: [deck0, deck1], names: ['A', 'B'], seed: 9, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
  const put = async (g: Game, p: 0 | 1, cardId: string, pos: { r: number; c: number }) => {
    await g.run(async () => { await g.summonCard(p, { iid: g.newIid(), cardId }, pos); });
    return g.unitAt(pos)!;
  };

  it('Goblin Lord has 4 Power and always tops its Horde', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const u = await put(g, 0, 'GoblinWarrior', { r: 2, c: 0 });
    await put(g, 0, 'GoblinLord', { r: 2, c: 0 });
    await put(g, 0, 'GoblinWarrior', { r: 2, c: 0 });
    expect(u.stack.length).toBe(3);
    expect(g.topDef(u).id).toBe('GoblinLord');
    expect(g.power(u)).toBe(4 + 3); // base 4, +1 per card in the Horde
  });

  it('Smite the Mighty cannot target an enemy\'s Stealthed husk, whose Power is hidden', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const open = await put(g, 1, 'Ogre', { r: 0, c: 0 }); // 4 Power: not mighty
    const big = await put(g, 1, 'Wrath', { r: 0, c: 2 }); // 9 Power, face up
    await g.run(async () => { await g.summonCard(1, { iid: g.newIid(), cardId: 'GreenDragon' }, { r: 0, c: 1 }, true); });
    const hidden = g.unitAt({ r: 0, c: 1 })!;
    expect(hidden.faceDown).toBe(true);
    const opts = g.targetOptions(0, getCard('SmiteTheMighty'))!;
    expect(opts).toContain(big.uid);
    expect(opts).not.toContain(hidden.uid); // a 6-Power dragon, but nobody can tell
    expect(opts).not.toContain(open.uid);
  });

  it('Primeval Dragon\'s Lost Magic pays for its spell; Goblin Mage casts for free', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    g.hand(0).push({ iid: g.newIid(), cardId: 'AstralAwakening' }); // costs 1
    await g.run(() => g.castFromAbility(0, (d) => (d.cost ?? 0) <= 3, 'Lost Magic', 'any', true));
    expect(g.hand(0).some((i) => i.cardId === 'AstralAwakening')).toBe(true); // no souls: nothing offered
    g.pl(0).tempSouls = 1;
    await g.run(() => g.castFromAbility(0, (d) => (d.cost ?? 0) <= 3, 'Lost Magic', 'any', true));
    expect(g.hand(0).some((i) => i.cardId === 'AstralAwakening')).toBe(false);
    expect(g.availableSouls(0)).toBe(0); // paid
    g.hand(0).push({ iid: g.newIid(), cardId: 'AstralAwakening' });
    await put(g, 0, 'GoblinMage', { r: 2, c: 1 });
    expect(g.hand(0).some((i) => i.cardId === 'AstralAwakening')).toBe(false); // cast with no souls at all
  });

  it('Kelpie carries the ally in its path forward instead of swapping with it', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const k = await put(g, 0, 'Waterhorse', { r: 2, c: 1 });
    const ally = await put(g, 0, 'Ogre', { r: 1, c: 1 }); // right where the Kelpie is going
    await g.run(() => g.doMove(k, { r: 1, c: 1 }, true));
    expect(k.pos).toEqual({ r: 1, c: 1 });
    expect(ally.pos).toEqual({ r: 0, c: 1 }); // stepped forward with it, not back into the Kelpie's old space
  });

  it("Kelpie's passengers step into enemies too (a battle), and one blocked by an ally stays put", async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const k = await put(g, 0, 'Waterhorse', { r: 2, c: 1 });
    const side = await put(g, 0, 'Wrath', { r: 2, c: 0 }); // 9 Power, beside the Kelpie
    const foe = await put(g, 1, 'Ogre', { r: 1, c: 0 }); // in the side passenger's way
    const stuck = await put(g, 0, 'Ogre', { r: 2, c: 2 });
    await put(g, 1, 'Wrath', { r: 0, c: 0 }); // keeps the board busy (not adjacent)
    const wall = await put(g, 0, 'IslandTortoise', { r: 1, c: 2 }); // an ally that isn't moving, in front of the other passenger
    await g.run(() => g.doMove(k, { r: 1, c: 1 }, true));
    expect(k.pos).toEqual({ r: 1, c: 1 });
    expect(g.alive(foe)).toBe(false); // the Wrath battled its way in
    expect(side.pos).toEqual({ r: 1, c: 0 });
    expect(stuck.pos).toEqual({ r: 2, c: 2 }); // blocked by the Tortoise: no swap
    expect(wall.pos).toEqual({ r: 1, c: 2 });
  });

  it('Undead Horseman carries its Undead into an enemy space as a battle', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const h = await put(g, 0, 'UndeadHorseman', { r: 2, c: 1 });
    const und = await put(g, 0, 'UndeadNecromancer', { r: 2, c: 0 });
    const foe = await put(g, 1, 'Drake', { r: 1, c: 0 });
    await g.run(() => g.doMove(h, { r: 1, c: 1 }, true));
    expect(h.pos).toEqual({ r: 1, c: 1 });
    expect(g.s.log.join(' | ')).toMatch(/Undead Necromancer attacks Drake/);
    expect(und.pos.r === 1 || !g.alive(und) || !g.alive(foe)).toBe(true);
  });

  it('Fae Matron may swap places with another of your husks at the start of every turn, never an enemy', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const m = await put(g, 0, 'FaeMatron', { r: 1, c: 0 }); // the middle row
    const ally = await put(g, 0, 'Drake', { r: 2, c: 2 }); // a 5-Power ally stuck in our back row
    const foe = await put(g, 1, 'Wrath', { r: 2, c: 1 }); // an enemy in our back row, about to cross
    await g.run(() => g.startTurn());
    expect(m.pos).toEqual({ r: 2, c: 2 });
    expect(ally.pos).toEqual({ r: 1, c: 0 }); // carried forward
    expect(foe.pos).toEqual({ r: 2, c: 1 }); // enemies are never offered
    await g.run(() => g.startTurn()); // swapping back would only set the ally back: the swap is optional, so the bot passes
    expect(m.pos).toEqual({ r: 2, c: 2 });
  });

  it('rebalanced spells: Rebuke stops attackers up to 6 Power; Lightning Strike deals 4', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    expect(getCard('Rebuke').text).toMatch(/6 or less/);
    const u = await put(g, 1, 'Wrath', { r: 0, c: 1 });
    g.hand(0).push({ iid: g.newIid(), cardId: 'LightningStrike' });
    await g.run(async () => { await g.castSpell(0, g.hand(0).at(-1)!.iid, { target: u.uid, free: true }); });
    expect(u.damage).toBe(4);
    expect([getCard('SnowBlind').cost, getCard('AwakenAncientMagic').cost, getCard('Emergence').cost]).toEqual([3, 20, 4]);
  });

  it('Mist Goblin is a Horde with Nullify, and joins only back-row Hordes like other Goblins', async () => {
    const d = getCard('MistGoblin');
    expect(d.text).toBe('Horde. Nullify.');
    expect(d.kw).toMatchObject({ horde: true, nullify: true });
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    await put(g, 0, 'GoblinWarrior', { r: 1, c: 1 }); // a Horde out on the middle row
    expect(g.summonSpaces(0, { iid: g.newIid(), cardId: 'MistGoblin' }).some((x) => x.r === 1 && x.c === 1)).toBe(false);
  });

  it('Island Tortoise: 15 Power, cannot be Commanded, and spells cannot target it', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const t = await put(g, 0, 'IslandTortoise', { r: 2, c: 1 });
    expect(g.power(t)).toBe(15);
    expect(g.canCommand(t)).toBe(false);
    expect(g.targetOptions(1, getCard('SmiteTheMighty'))).not.toContain(t.uid);
  });

  it('Null Magic answers a spell and happens first: a Pitfall it answers never kills', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const a = await put(g, 0, 'Ogre', { r: 1, c: 1 });
    const d = await put(g, 1, 'Ogre', { r: 0, c: 1 });
    g.s.battle = { attacker: a.uid, defender: d.uid, from: { r: 1, c: 1 }, at: { r: 0, c: 1 }, mods: {}, locked: null,
      silenced: [], revealed: [], ended: false, resummon: [false, false], drownIfKilled: [] };
    g.hand(0).push({ iid: g.newIid(), cardId: 'NullMagic' });
    g.pl(0).tempSouls = 3;
    const pit = { iid: g.newIid(), cardId: 'Pitfall' };
    g.hand(1).push(pit);
    await g.run(async () => { await g.castSpell(1, pit.iid, { free: true }); });
    expect(g.alive(a)).toBe(true); // the Pitfall was cancelled before it resolved
    expect(g.s.battle!.nulled).toBe(true);
    expect(g.availableSouls(0)).toBe(0); // Null Magic cost 3
    expect(g.pl(1).purgatory.some((i) => i.cardId === 'Pitfall')).toBe(true); // the cancelled spell is still spent
  });

  it('Null Magic undoes the spells already cast in a battle and stops any more', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const a = await put(g, 0, 'Ogre', { r: 1, c: 1 });
    const d = await put(g, 1, 'Ogre', { r: 0, c: 1 });
    g.s.battle = { attacker: a.uid, defender: d.uid, from: { r: 1, c: 1 }, at: { r: 0, c: 1 }, mods: {}, locked: null,
      silenced: [], revealed: [], ended: false, resummon: [false, false], drownIfKilled: [] };
    const give = (p: 0 | 1, id: string) => { const i = { iid: g.newIid(), cardId: id }; g.hand(p).push(i); return i.iid; };
    const base = g.power(a);
    await g.run(async () => { await g.castSpell(0, give(0, 'Bloodsurge'), { free: true }); });
    await g.run(async () => { await g.castSpell(0, give(0, 'Silence'), { free: true }); });
    expect(g.power(a)).toBe(base + 4);
    expect(g.s.battle!.silenced).toContain(d.uid);
    const later = give(0, 'Battle');
    g.pl(0).tempSouls = 5; g.pl(1).tempSouls = 5;
    await g.run(async () => { await g.castSpell(1, give(1, 'NullMagic'), {}); });
    expect(g.power(a)).toBe(base); // Bloodsurge unmade
    expect(g.s.battle!.silenced).toEqual([]); // Silence unmade
    expect(g.canCastNow(0, later, true)).toBe(false); // and nothing more this battle
  });

  it('both battling Primeval Dragons cast: the attacker Silencing the defender with Lost Magic does not stop its trigger', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const att = await put(g, 0, 'PrimevalDragon', { r: 1, c: 1 });
    const def = await put(g, 1, 'PrimevalDragon', { r: 0, c: 1 });
    g.hand(0).push({ iid: g.newIid(), cardId: 'Silence' });
    g.hand(1).push({ iid: g.newIid(), cardId: 'AstralAwakening' });
    g.pl(0).tempSouls = 2; g.pl(1).tempSouls = 1;
    await g.run(() => g.battle(att, def, { r: 1, c: 1 }));
    const log = g.s.log.join(' | ');
    expect(log).toMatch(/Primeval Dragon is Silenced/);
    expect(g.hand(1).some((i) => i.cardId === 'AstralAwakening')).toBe(false); // the Silenced defender still cast
    expect(log.indexOf('is Silenced')).toBeLessThan(log.lastIndexOf('Astral Awakening'));
  });

  it('a Goblin summoned under a Goblin Lord still gets its summon effect, then the Lord takes the top again', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const u = await put(g, 0, 'GoblinLord', { r: 2, c: 0 });
    g.hand(0).push({ iid: g.newIid(), cardId: 'AstralAwakening' });
    const before = g.hand(0).length;
    await put(g, 0, 'GoblinMage', { r: 2, c: 0 });
    expect(g.hand(0).some((i) => i.cardId === 'AstralAwakening')).toBe(false); // the Mage cast it
    expect(g.hand(0).length).toBe(before - 1 + 2); // and it drew 2
    expect(u.stack.map((i) => i.cardId)).toEqual(['GoblinMage', 'GoblinLord']);
  });

  it('Fae Fairy makes the first spell each turn cost 1 less', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    await put(g, 0, 'FaeFairy', { r: 2, c: 1 });
    const strike = getCard('LightningStrike');
    expect(g.spellCost(0, strike)).toBe((strike.cost ?? 0) - 1);
    g.pl(0).castThisTurn = 1;
    expect(g.spellCost(0, strike)).toBe(strike.cost ?? 0);
  });

  it('Mist Fae casts spells from Purgatory, then Drowns them', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    await put(g, 0, 'MistFae', { r: 2, c: 1 });
    const enemy = await put(g, 1, 'GoblinWarrior', { r: 0, c: 1 });
    const spell = { iid: g.newIid(), cardId: 'LightningStrike' };
    g.pl(0).purgatory.push(spell);
    g.pl(0).tempSouls = 10;
    expect(g.canCastNow(0, spell.iid, false)).toBe(true);
    await g.run(async () => { await g.castSpell(0, spell.iid, { target: enemy.uid }); });
    expect(g.alive(enemy)).toBe(false);
    const drowned = g.pl(0).purgatory.find((i) => i.iid === spell.iid)!;
    expect(drowned.faceDown).toBe(true);
    expect(g.canCastNow(0, spell.iid, false)).toBe(false);
  });

  it('Arch-Fae no longer fades at the end of a turn with no spell cast (rebalance)', async () => {
    const g = make(Array(20).fill('Drake'));
    await g.startAction();
    const arch = await put(g, 0, 'ArchFae', { r: 2, c: 1 });
    await g.endTurnAction(0);
    expect(g.alive(arch)).toBe(true);
  });
});

describe('reworked Bind and Region cards', () => {
  const make = () => Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 11, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
  const put = async (g: Game, p: 0 | 1, cardId: string, pos: { r: number; c: number }) => {
    await g.run(async () => { await g.summonCard(p, { iid: g.newIid(), cardId }, pos); });
    return g.unitAt(pos)!;
  };

  it('Fleeing Jackalope returns to hand when it dies', async () => {
    const g = make();
    await g.startAction();
    const u = await put(g, 0, 'Jackalope', { r: 2, c: 0 });
    await g.run(() => g.kill(u));
    expect(g.hand(0).some((i) => i.cardId === 'Jackalope')).toBe(true);
    expect(g.pl(0).souls.some((i) => i.cardId === 'Jackalope')).toBe(false);
  });

  it('Deathless Whale draws 3 and shuffles itself into the deck', async () => {
    const g = make();
    await g.startAction();
    const u = await put(g, 0, 'DeathlessWhale', { r: 2, c: 0 });
    const hand = g.hand(0).length, deck = g.pl(0).deck.length;
    await g.run(() => g.kill(u));
    expect(g.hand(0).length).toBe(hand + 3);
    expect(g.pl(0).deck.length).toBe(deck - 3 + 1);
    expect(g.pl(0).deck.some((i) => i.cardId === 'DeathlessWhale')).toBe(true);
  });

  it('a Goblin Lord summoned into a Horde by Shadow Goblin rises to the top', async () => {
    const g = make();
    await g.startAction();
    const horde = await put(g, 0, 'ShadowGoblin', { r: 2, c: 1 });
    g.hand(0).push({ iid: g.newIid(), cardId: 'GoblinLord' }, { iid: g.newIid(), cardId: 'GoblinWarrior' });
    // Take every Goblin offered.
    (g as unknown as { choose: (p: number, c: { options: { iid: number }[] }) => Promise<number[]> }).choose = async (_p, c) => c.options.map((o) => o.iid);
    await g.run(async () => { await getCard('ShadowGoblin').onAmbush!(g, horde); });
    expect(horde.stack.map((i) => i.cardId)).toHaveLength(3);
    expect(g.topDef(horde).id).toBe('GoblinLord');
  });

  it('a husk with no soul goes straight to Purgatory when it dies; one with a soul lingers', async () => {
    const g = make();
    await g.startAction();
    expect(getCard('Homunculus').souls ?? 0).toBe(0);
    const empty = await put(g, 0, 'Homunculus', { r: 2, c: 0 });
    const drake = await put(g, 0, 'Drake', { r: 2, c: 2 });
    await g.run(() => g.kill(empty));
    await g.run(() => g.kill(drake));
    expect(g.pl(0).souls.map((i) => i.cardId)).toEqual(['Drake']);
    expect(g.pl(0).purgatory.some((i) => i.cardId === 'Homunculus')).toBe(true);
  });

  it('Undead Necromancer gives your other Undead +2 Power', async () => {
    const g = make();
    await g.startAction();
    const ghoul = await put(g, 0, 'UndeadGhoul', { r: 2, c: 0 });
    const before = g.power(ghoul);
    const necro = await put(g, 0, 'UndeadNecromancer', { r: 2, c: 2 });
    expect(g.power(ghoul)).toBe(before + 2);
    expect(g.power(necro)).toBe(3);
  });

  it('Soul Teather returns a cheap card from Purgatory to hand; Curious Sphynx discounts other regions', async () => {
    const g = make();
    await g.startAction();
    const spell = { iid: g.newIid(), cardId: 'SoulTeather' };
    g.hand(0).push(spell);
    g.pl(0).purgatory.push({ iid: g.newIid(), cardId: 'GiantSpider' });
    await g.run(async () => { await g.castSpell(0, spell.iid, {}); });
    expect(g.hand(0).some((i) => i.cardId === 'GiantSpider')).toBe(true);
    await put(g, 0, 'CuriousSphynx', { r: 2, c: 1 });
    expect(g.spellCost(0, getCard('LightningStrike'))).toBe((getCard('LightningStrike').cost ?? 0) - 1);
    expect(g.spellCost(0, getCard('Pitfall'))).toBe(getCard('Pitfall').cost);
  });
});

describe('Undead Skeleton revive inside a Horde', () => {
  /** Always revives, and stacks risen cards onto a Horde when it can. */
  class Reviver extends HeuristicAgent {
    async choose(g: Game, p: PlayerId, c: Parameters<HeuristicAgent['choose']>[2]) {
      if (c.kind === 'yesno') return true;
      if (c.kind === 'space') return c.options.find((x) => g.unitAt(x)) ?? c.options[0];
      return super.choose(g, p, c);
    }
  }
  const make = () => Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 12, first: 0 }, [new Reviver(), new HeuristicAgent()]);

  it('Vampire Deathlord never rises off its own death, only when another husk dies', async () => {
    const g = make();
    await g.startAction();
    // A tie: the Deathlord and a 5-Power enemy die together. Its Bloodlust must not answer that.
    const lord = await (async () => { await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'VampireDeathlord' }, { r: 1, c: 1 }); }); return g.unitAt({ r: 1, c: 1 })!; })();
    await g.run(async () => { await g.summonCard(1, { iid: g.newIid(), cardId: 'Bludwurm' }, { r: 0, c: 1 }); });
    expect(g.power(lord)).toBe(g.power(g.unitAt({ r: 0, c: 1 })!));
    await g.moveAction(0, lord.uid, { r: 0, c: 1 });
    expect(g.unitsOf(0).some((u) => g.topDef(u).id === 'VampireDeathlord')).toBe(false);
    expect(g.pl(0).purgatory.some((i) => i.cardId === 'VampireDeathlord')).toBe(true);
    // Later, another enemy husk dies: now the Deathlord may rise from Purgatory.
    await g.run(async () => { await g.summonCard(1, { iid: g.newIid(), cardId: 'Drake' }, { r: 0, c: 2 }); });
    await g.run(() => g.kill(g.unitAt({ r: 0, c: 2 })!));
    expect(g.unitsOf(0).some((u) => g.topDef(u).id === 'VampireDeathlord')).toBe(true);
  });

  it('every Skeleton in a dying Horde may rise, and they can stack into a new Horde', async () => {
    const g = make();
    await g.startAction();
    const pos = { r: 1, c: 1 }; // not the back row, so the risen Skeletons must be summoned fresh
    for (let k = 0; k < 3; k++) await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'SkeletonWarrior' }, pos); });
    const horde = g.unitAt(pos)!;
    expect(horde.stack.length).toBe(3);
    await g.run(() => g.kill(horde, { battle: true }));
    expect(g.unitAt(pos)).toBeUndefined();
    const risen = g.unitsOf(0).filter((u) => g.topDef(u).id === 'SkeletonWarrior');
    expect(risen.reduce((a, u) => a + u.stack.length, 0)).toBe(3); // all three rose
    expect(risen.length).toBe(1); // and stacked back into one Horde
    expect(risen[0].pos.r).toBe(2);
    expect(g.pl(0).souls.length).toBe(0);
  });

  it('a Skeleton killed in battle rises only after the winner has moved into its space', async () => {
    const g = make();
    await g.startAction();
    const home = { r: 2, c: 1 }; // player 0's back row
    await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'SkeletonWarrior' }, home); });
    await g.run(async () => { await g.summonCard(1, { iid: g.newIid(), cardId: 'Drake' }, { r: 1, c: 1 }); });
    const drake = g.unitAt({ r: 1, c: 1 })!, skel = g.unitAt(home)!;
    await g.run(() => g.battle(drake, skel, { r: 1, c: 1 }));
    expect(g.unitAt(home)?.uid).toBe(drake.uid); // the winner took the space
    const risen = g.unitsOf(0).filter((u) => g.topDef(u).id === 'SkeletonWarrior');
    expect(risen.length).toBe(1); // and the Skeleton rose somewhere else in the back row
    expect(risen[0].pos.r).toBe(2);
  });

  it('a Skeleton with no room left to rise after the battle dies instead', async () => {
    const g = make();
    await g.startAction();
    const home = { r: 2, c: 1 };
    await g.run(async () => {
      await g.summonCard(0, { iid: g.newIid(), cardId: 'SkeletonWarrior' }, home);
      await g.summonCard(0, { iid: g.newIid(), cardId: 'Ogre' }, { r: 2, c: 0 });
      await g.summonCard(0, { iid: g.newIid(), cardId: 'Ogre' }, { r: 2, c: 2 });
      await g.summonCard(1, { iid: g.newIid(), cardId: 'Drake' }, { r: 1, c: 1 });
    });
    const drake = g.unitAt({ r: 1, c: 1 })!, skel = g.unitAt(home)!;
    await g.run(() => g.battle(drake, skel, { r: 1, c: 1 }));
    expect(g.unitAt(home)?.uid).toBe(drake.uid);
    expect(g.unitsOf(0).some((u) => g.topDef(u).id === 'SkeletonWarrior')).toBe(false);
    expect(g.pl(0).purgatory.map((i) => i.cardId)).toContain('SkeletonWarrior'); // no soul to linger (0 souls): straight to Purgatory
  });

  it('a Skeleton killed off the top of a Horde may rise too', async () => {
    const g = make();
    await g.startAction();
    const pos = { r: 1, c: 0 };
    for (let k = 0; k < 2; k++) await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'SkeletonWarrior' }, pos); });
    const horde = g.unitAt(pos)!;
    await g.run(() => g.kill(horde));
    expect(horde.stack.length).toBe(1); // the rest of the Horde stays
    const elsewhere = g.unitsOf(0).filter((u) => u !== horde);
    expect(elsewhere.map((u) => g.topDef(u).id)).toEqual(['SkeletonWarrior']);
  });
});

describe('Pheonix', () => {
  it('Death: moves up to 3 husks from Purgatory to Lingering Souls', async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 13, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'Pheonix' }, { r: 2, c: 1 }); });
    const pl = g.pl(0);
    for (const cardId of ['Ogre', 'Thrull', 'Drake', 'GiantSpider']) pl.purgatory.push({ iid: g.newIid(), cardId });
    pl.purgatory.push({ iid: g.newIid(), cardId: 'LightningStrike' });
    await g.run(() => g.kill(g.unitAt({ r: 2, c: 1 })!));
    const moved = pl.souls.filter((i) => i.cardId !== 'Pheonix');
    expect(moved.length).toBe(3);
    expect(moved.every((i) => g.def(i).type === 'creature')).toBe(true);
    expect(pl.purgatory.map((i) => i.cardId)).toContain('LightningStrike'); // spells stay
    expect(pl.purgatory.length).toBe(2);
  });
});

describe('draws', () => {
  const make = () => Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Drake')], names: ['A', 'B'], seed: 31, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
  it('the bot declines a draw in a live game', async () => {
    const g = make();
    await g.startAction();
    expect(g.botAcceptsDraw(1).accept).toBe(false);
  });
  it('the bot always accepts when a position repeats, the game stalls, or the match is frozen', async () => {
    const g = make();
    await g.startAction();
    expect(g.botAcceptsDraw(1, true).accept).toBe(true);
    // A position seen at an earlier turn's start comes around again.
    g.s.history = [g.signature(), 'something else', g.signature()];
    expect(g.botAcceptsDraw(1)).toMatchObject({ accept: true, reason: 'the same position has come around again' });
    // Or nothing has died or scored for a long time.
    g.s.history = [];
    g.s.turn = 30; g.s.lastProgressTurn = 10;
    expect(g.botAcceptsDraw(1).accept).toBe(true);
  });
  it('an agreed draw ends the match', async () => {
    const g = make();
    await g.startAction();
    g.agreeDraw();
    expect(g.s.winner).toBe('draw');
  });
});

describe('home ground', () => {
  const vast = ['GiantCrab', 'GiantCrab', 'SeaSerpent', 'SeaSerpent', 'Waterhorse', 'Waterhorse', 'GorgingFish', 'GorgingFish', ...Array(12).fill('Drake')];
  const put = async (g: Game, p: 0 | 1, cardId: string, pos: { r: number; c: number }) => {
    await g.run(async () => { await g.summonCard(p, { iid: g.newIid(), cardId }, pos); });
    return g.unitAt(pos)!;
  };
  it('creatures fight at +1 Power in their home region, on both sides, and nowhere else', async () => {
    const g = Game.create({ decks: [vast, vast], names: ['A', 'B'], seed: 5, first: 0, arena: 'Vast' }, [new HeuristicAgent(), new HeuristicAgent()]);
    expect(g.hand(0).length).toBe(5); // no more 6-card hands from a regional deck
    const crab = await put(g, 0, 'GiantCrab', { r: 2, c: 0 });
    const theirs = await put(g, 1, 'Waterhorse', { r: 0, c: 0 });
    const drake = await put(g, 0, 'Drake', { r: 2, c: 2 });
    expect(g.power(crab)).toBe(getCard('GiantCrab').power! + 1);
    expect(g.power(theirs)).toBe(getCard('Waterhorse').power! + 1);
    expect(g.power(drake)).toBe(getCard('Drake').power!); // an Acropolis husk isn't at home in the Vast
  });
  it('duels and constructed matches are neutral ground: no arena, no bonus for anyone', async () => {
    const g = Game.create({ decks: [vast, vast], names: ['A', 'B'], seed: 5, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    const acro = CARDS.find((c) => c.region === 'Basics' && c.type === 'creature')!;
    const u = await put(g, 0, acro.id, { r: 2, c: 0 });
    const crab = await put(g, 0, 'GiantCrab', { r: 2, c: 2 });
    expect(g.power(u)).toBe(acro.power!);
    expect(g.power(crab)).toBe(getCard('GiantCrab').power!);
  });
});

describe('bot knowledge', () => {
  it("plans without seeing the opponent's hand, Spell Pool or deck", async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Battle')], names: ['Bot', 'You'], seed: 11, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    g.pl(1).spells.push({ iid: 9200, cardId: 'Bloodsurge' });
    const v = botView(g, 0);
    const yours = v.pl(1);
    expect(yours.hand.length).toBe(g.hand(1).length); // how many cards is public; what they are is not
    expect([...yours.hand, ...yours.spells, ...yours.deck].every((i) => i.cardId === 'Unknown')).toBe(true);
    expect(v.castable(1, true)).toEqual([]);
    expect(v.hand(0).map((i) => i.cardId)).toEqual(g.hand(0).map((i) => i.cardId)); // its own cards it knows
    expect(g.pl(1).spells.some((i) => i.cardId === 'Bloodsurge')).toBe(true); // the real game is untouched
  });
});

describe('bot and stealth', () => {
  it("can't see under the opponent's face-down husks, and values hiding its own", async () => {
    const g = Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('SeaSerpent')], names: ['Bot', 'You'], seed: 12, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
    await g.startAction();
    await g.run(async () => { const i = g.pl(1).deck.pop()!; await g.summonCard(1, i, { r: 0, c: 1 }, true); });
    const v = botView(g, 0);
    const hidden = v.unitsOf(1)[0];
    expect(v.topDef(hidden).id).toBe('UnknownHusk'); // not the 5-Power Sea Serpent
    expect(g.topDef(g.unitsOf(1)[0]).id).toBe('SeaSerpent');
    // The same husk is worth more to its owner hidden than shown.
    const shown = g.clone([new HeuristicAgent(), new HeuristicAgent()]);
    shown.unitsOf(1)[0].faceDown = false;
    expect(evaluate(g, 1)).toBeGreaterThan(evaluate(shown, 1));
  });
});
