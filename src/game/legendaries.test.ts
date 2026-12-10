// The four Legendaries, Storm Surge, and the reworked cards from the playtest rebalance (Hollowlands Card List).
import { describe, expect, it } from 'vitest';
import { HeuristicAgent } from './bot';
import { getCard } from './cards';
import { validateDeck } from './decks';
import { Game } from './engine';
import type { PlayerId } from './types';

const make = (deck0: string[] = Array(20).fill('Drake'), deck1: string[] = Array(20).fill('Drake')) =>
  Game.create({ decks: [deck0, deck1], names: ['A', 'B'], seed: 21, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);
const put = async (g: Game, p: PlayerId, cardId: string, pos: { r: number; c: number }) => {
  await g.run(async () => { await g.summonCard(p, { iid: g.newIid(), cardId }, pos); });
  return g.unitAt(pos)!;
};
const card = (g: Game, cardId: string) => ({ iid: g.newIid(), cardId });

describe('Legendaries', () => {
  it('are one per deck', () => {
    const deck = ['AzhogUndeadArtery', 'AzhogUndeadArtery', ...Array(18).fill('Drake')];
    expect(validateDeck(deck).join(' ')).toMatch(/Legendary/);
    expect(validateDeck(['AzhogUndeadArtery', ...Array(19).fill('Drake')]).join(' ')).not.toMatch(/Legendary/);
  });

  it('Azhog is Condemned when drawn, and kills a husk at the end of its owner\'s turn', async () => {
    const g = make();
    g.pl(0).deck.push(card(g, 'AzhogUndeadArtery'));
    await g.run(async () => { await g.draw(0, 1); });
    expect(g.hand(0).some((i) => i.cardId === 'AzhogUndeadArtery')).toBe(false);
    expect(g.pl(0).purgatory.some((i) => i.cardId === 'AzhogUndeadArtery')).toBe(true);

    await g.startAction();
    await put(g, 0, 'AzhogUndeadArtery', { r: 2, c: 1 });
    const foe = await put(g, 1, 'Ogre', { r: 0, c: 0 });
    await g.endTurnAction(0);
    expect(g.alive(foe)).toBe(false);
    expect(getCard('AzhogUndeadArtery').kw?.nullify).toBe(true);
  });

  it('Oubolith is Condemned unless fed 10 souls; fed, it reaps every dying husk into its owner\'s souls', async () => {
    const starved = make();
    await starved.startAction();
    await put(starved, 0, 'OubolithSoulReaper', { r: 2, c: 1 });
    expect(starved.unitsOf(0).length).toBe(0);
    expect(starved.pl(0).purgatory.some((i) => i.cardId === 'OubolithSoulReaper')).toBe(true);

    const g = make();
    await g.startAction();
    g.pl(0).tempSouls = 10;
    const o = await put(g, 0, 'OubolithSoulReaper', { r: 2, c: 1 });
    expect(g.alive(o)).toBe(true);
    expect(g.pl(0).tempSouls).toBe(0);
    const foe = await put(g, 1, 'Wrath', { r: 0, c: 0 }); // 0 souls: would normally go to Purgatory
    await g.run(() => g.kill(foe));
    expect(g.pl(0).souls.some((i) => i.cardId === 'Wrath')).toBe(true);
    expect(g.pl(1).purgatory.some((i) => i.cardId === 'Wrath')).toBe(false);
  });

  it('Krusc kills each back-row card once: Undead Skeletons that rise onto their own Horde don\'t loop forever', async () => {
    const g = make();
    await g.startAction();
    const krusc = card(g, 'KruscVoracious');
    g.hand(0).push(krusc);
    await put(g, 0, 'SkeletonWarrior', { r: 2, c: 0 });
    await put(g, 0, 'SkeletonWarrior', { r: 2, c: 1 });
    await put(g, 0, 'SkeletonWarrior', { r: 2, c: 1 }); // a Horde of two
    await put(g, 0, 'GoblinWarrior', { r: 2, c: 2 });
    g.s.summoned = false;
    await g.summonAction(0, krusc.iid, { r: 2, c: 2 }, false); // used to never return
    expect(g.s.summoned).toBe(true);
    expect(g.pl(0).souls.some((i) => i.cardId === 'GoblinWarrior')).toBe(true);
  });

  it('Krusc can only be summoned onto a full back row of your husks, which it kills; then it may cast any spell, paid', async () => {
    const g = make();
    await g.startAction();
    const krusc = card(g, 'KruscVoracious');
    g.hand(0).push(krusc);
    const strike = card(g, 'LightningStrike');
    g.pl(0).spells.push(strike);
    expect(g.summonSpaces(0, krusc)).toEqual([]);
    for (const c of [0, 1, 2]) await put(g, 0, 'GoblinWarrior', { r: 2, c });
    const foe = await put(g, 1, 'Ogre', { r: 0, c: 1 });
    expect(g.summonSpaces(0, krusc).length).toBe(3);
    g.s.summoned = false;
    await g.summonAction(0, krusc.iid, { r: 2, c: 1 }, false);
    expect(g.unitsOf(0).map((u) => g.topDef(u).id)).toEqual(['KruscVoracious']);
    // The devoured back row's souls pay for the spell: Lightning Strike is cast at once, and some of them are spent.
    expect(g.pl(0).spells.includes(strike)).toBe(false);
    expect(g.pl(0).souls.filter((i) => i.cardId === 'GoblinWarrior').length).toBeLessThan(3);
    expect(foe.damage).toBe(4);

    // No hunger any more: its turn comes round with nothing in hand and it lives.
    g.pl(0).hand = [];
    g.pl(0).deck = [];
    await g.endTurnAction(0);
    await g.endTurnAction(1);
    expect(g.unitsOf(0).length).toBe(1);
  });

  it('Levianeoth Drowns 5 Purgatory cards to be summoned, then the tide pushes every enemy husk back', async () => {
    const g = make();
    await g.startAction();
    const lev = card(g, 'LevianeothSurgingTide');
    g.hand(0).push(lev);
    for (let k = 0; k < 4; k++) g.pl(0).purgatory.push(card(g, 'Drake'));
    expect(g.summonSpaces(0, lev)).toEqual([]);
    g.pl(0).purgatory.push(card(g, 'Drake'));
    const mine = await put(g, 0, 'Ogre', { r: 1, c: 0 });
    const theirs = await put(g, 1, 'Ogre', { r: 1, c: 2 });
    g.s.summoned = false;
    await g.summonAction(0, lev.iid, { r: 2, c: 1 }, false);
    expect(g.pl(0).purgatory.filter((i) => i.faceDown).length).toBe(5);
    expect(mine.pos).toEqual({ r: 1, c: 0 }); // its own side stays put
    expect(theirs.pos).toEqual({ r: 0, c: 2 }); // pushed back toward its own side
    expect(g.unitAt({ r: 2, c: 1 }) && g.topDef(g.unitAt({ r: 2, c: 1 })!).id).toBe('LevianeothSurgingTide'); // it doesn't surge itself
  });
});

describe('Storm Surge and the rebalanced spells', () => {
  it('Storm Surge drives an enemy husk back one space, if the space is free', async () => {
    const g = make();
    await g.startAction();
    const foe = await put(g, 1, 'Ogre', { r: 1, c: 1 });
    const s = card(g, 'StormSurge');
    g.hand(0).push(s);
    g.pl(0).tempSouls = 3;
    await g.castAction(0, s.iid, foe.uid);
    expect(foe.pos).toEqual({ r: 0, c: 1 });
  });

  it('Buried in Snow returns a husk to its owner\'s hand', async () => {
    const g = make();
    await g.startAction();
    const foe = await put(g, 1, 'Ogre', { r: 0, c: 1 });
    const s = card(g, 'BuriedinSnow');
    g.hand(0).push(s);
    g.pl(0).tempSouls = 2;
    await g.castAction(0, s.iid, foe.uid);
    expect(g.alive(foe)).toBe(true); // it costs 3 souls
    g.pl(0).tempSouls = 3;
    await g.castAction(0, s.iid, foe.uid);
    expect(g.alive(foe)).toBe(false);
    expect(g.hand(1).some((i) => i.cardId === 'Ogre')).toBe(true);
  });

  it('Bloat Drowns one of the opponent\'s Lingering Souls, for free', async () => {
    const g = make();
    await g.startAction();
    g.pl(1).souls.push(card(g, 'Thrull'));
    const s = card(g, 'Bloat');
    g.hand(0).push(s);
    await g.castAction(0, s.iid);
    expect(g.pl(1).souls.length).toBe(0);
    expect(g.pl(1).purgatory.find((i) => i.cardId === 'Thrull')?.faceDown).toBe(true);
  });

  it('Awaken Ancient Magic wins the game', async () => {
    const g = make();
    await g.startAction();
    const s = card(g, 'AwakenAncientMagic');
    g.hand(0).push(s);
    g.pl(0).tempSouls = 25;
    await g.castAction(0, s.iid);
    expect(g.s.winner).toBe(0);
  });
});

describe('reworked husks', () => {
  it('Vampire Spawn answers only an enemy death (Bloodlust), from hand', async () => {
    const g = make();
    await g.startAction();
    g.hand(0).push(card(g, 'VampireSpawn'));
    const own = await put(g, 0, 'Ogre', { r: 2, c: 0 });
    await g.run(() => g.kill(own));
    expect(g.unitsOf(0).some((u) => g.topDef(u).id === 'VampireSpawn')).toBe(false);
    const foe = await put(g, 1, 'Ogre', { r: 0, c: 0 });
    await g.run(() => g.kill(foe));
    expect(g.unitsOf(0).some((u) => g.topDef(u).id === 'VampireSpawn')).toBe(true);
  });

  it('Undead Goliath lurches forward on an enemy death, not a friendly one', async () => {
    const g = make();
    await g.startAction();
    const gol = await put(g, 0, 'UndeadGoliath', { r: 2, c: 1 });
    const own = await put(g, 0, 'Ogre', { r: 2, c: 0 });
    await g.run(() => g.kill(own));
    expect(gol.pos).toEqual({ r: 2, c: 1 });
    const foe = await put(g, 1, 'Ogre', { r: 0, c: 0 });
    await g.run(() => g.kill(foe));
    expect(gol.pos).toEqual({ r: 1, c: 1 });
  });

  it('Murk Goblin is 2 Power, 5 when attacking; Hag\'s +2 lasts only the turn', async () => {
    const g = make();
    await g.startAction();
    const mg = await put(g, 0, 'MurkGoblin', { r: 2, c: 0 });
    expect(g.power(mg)).toBe(2);
    g.addTurnBuff(mg, 2, 'Hag of the Murk');
    expect(g.power(mg)).toBe(4);
    await g.endTurnAction(0);
    expect(g.power(mg)).toBe(2);
  });
});

describe('playtest fixes', () => {
  it('Krusc cannot be slipped into play by a spell or a swap without devouring a full back row', async () => {
    const g = make();
    await g.startAction();
    g.pl(0).hand = [card(g, 'KruscVoracious')];
    g.pl(0).souls.push(...Array.from({ length: 5 }, () => card(g, 'SoulLilly')));
    await put(g, 0, 'GoblinWarrior', { r: 2, c: 0 }); // a back row that isn't full
    expect(g.def('Enshroud').canCast!(g, 0)).toBe(false);
    const warg = await put(g, 0, 'Ogre', { r: 1, c: 1 });
    const opts: unknown[] = [];
    g.agents[0] = { choose: async (_g, _p, c) => { if (c.kind === 'cards') opts.push(...c.options); return HeuristicAgent.prototype.choose.call(new HeuristicAgent(), _g, _p, c); } };
    await g.run(() => g.def('MurkWarg').onAmbush!(g, warg));
    expect(opts).toEqual([]); // Murk Warg can't swap Krusc in
    expect(g.unitsOf(0).some((u) => g.topDef(u).id === 'KruscVoracious')).toBe(false);
  });

  it('The Kraken has +1 Power for every Drowned card, in either Purgatory', async () => {
    const g = make();
    await g.startAction();
    const k = await put(g, 0, 'TheKraken', { r: 2, c: 1 });
    expect(g.power(k)).toBe(4);
    g.pl(0).purgatory.push({ ...card(g, 'Drake'), faceDown: true }, { ...card(g, 'Ogre'), faceDown: true });
    g.pl(1).purgatory.push({ ...card(g, 'Drake'), faceDown: true }, card(g, 'Thrull')); // a face-up card isn't Drowned
    expect(g.power(k)).toBe(7);
  });
});
