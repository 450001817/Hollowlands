import { describe, expect, it } from 'vitest';
import { Campaign, DRAFT_TOTAL, challengeGain, autoBuild, botNames } from './campaign';
import { Rng } from './rng';
import { DEFAULT_LOOK } from './profile';

const three = () => {
  const c = Campaign.create({ players: 8, seed: 21, humans: ['Ana', 'Bo', 'Cy'].map((name) => ({ name, look: DEFAULT_LOOK })) });
  c.onPrize = () => {}; c.onFinished = () => {}; // no browser storage in tests
  return c;
};

describe('a game with several real players', () => {
  it('seats the humans first and fills the rest with bots', () => {
    const c = three();
    expect(c.s.players.map((p) => p.human)).toEqual([true, true, true, false, false, false, false, false]);
    expect(c.s.players.slice(0, 3).map((p) => p.name)).toEqual(['Ana', 'Bo', 'Cy']);
  });

  it('names the bots afresh each game, never twice in one game, and never after a human', () => {
    const a = Campaign.create({ players: 8, seed: 1 }).s.players.slice(1).map((p) => p.name);
    const b = Campaign.create({ players: 8, seed: 2 }).s.players.slice(1).map((p) => p.name);
    expect(new Set(a).size).toBe(7);
    expect(a).not.toEqual(b);
    const many = botNames(new Rng(3), 60, ['Ossia']);
    expect(new Set(many.map((n) => n.toLowerCase())).size).toBe(60);
    expect(many).not.toContain('Ossia');
  });

  it('passes the draft packs only once every human has picked', () => {
    const c = three();
    const before = c.s.draft!.packs.map((p) => [...p]);
    c.draftPick(0, 0);
    c.draftPick(0, 1);
    expect(c.s.draft!.picks[0]).toHaveLength(0); // still waiting on Cy
    expect(c.s.draft!.packs[0]).toEqual(before[0]);
    c.draftPick(2, 2);
    expect(c.s.draft!.picks.every((p) => p.length === 1)).toBe(true);
    expect(c.s.draft!.picks[2][0]).toBe(before[2][2]);
    // A player can't pick out of turn, from a card that isn't there, or for someone else's (bot) seat.
    c.draftPick(99, 0); c.draftPick(0, 5);
    expect(c.s.draft!.chosen![0]).toBeNull();
  });

  it('starts the first run when every human is ready, and the duels when every soul is home', () => {
    const c = three();
    while (c.s.phase === 'draft') for (const seat of [0, 1, 2]) c.draftPick(0, seat);
    expect(c.player(0).deck).toHaveLength(DRAFT_TOTAL);
    for (const seat of [0, 1]) { c.setBuild(seat, autoBuild(c.player(seat).deck)); c.finishBuild(seat); }
    expect(c.s.phase).toBe('build');
    c.setBuild(2, autoBuild(c.player(2).deck)); c.finishBuild(2);
    expect(c.s.phase).toBe('region');
    for (const seat of [0, 1, 2]) c.chooseRegion(seat, 'Peaks');
    for (const seat of [0, 1]) c.returnHome(seat);
    expect(c.s.phase).toBe('explore'); // Cy is still out in the wilds
    expect(c.player(0).recalled).toBe(true);
    // Ana and Bo came home early: they can already build (and get ready) while Cy is out.
    expect(c.canBuild(0)).toBe(true);
    expect(c.canBuild(2)).toBe(false);
    c.finishBuild(0);
    expect(c.player(0).ready).toBe(true);
    c.returnHome(2);
    expect(c.s.phase).toBe('prep'); // home: deck building before the duels
  });

  it('starts the duels when everyone is ready and the bots are back, or when time runs out', async () => {
    const c = three();
    while (c.s.phase === 'draft') for (const seat of [0, 1, 2]) c.draftPick(0, seat);
    for (const seat of [0, 1, 2]) { c.setBuild(seat, autoBuild(c.player(seat).deck)); c.finishBuild(seat); }
    for (const seat of [0, 1, 2]) { c.chooseRegion(seat, 'Vast'); c.returnHome(seat); }
    await c.runBots();
    expect(c.s.phase).toBe('prep');
    c.finishBuild(0);
    c.forceReady(); // the 5 minutes are up: Bo and Cy play the decks they have
    expect(c.s.phase).toBe('duels');
  }, 60000);

  it('finds each player their own duel, and gives every human their own prize packs', () => {
    const c = three();
    c.s.duels = c.pair(c.s.players.map((p) => p.seat), true);
    for (const seat of [0, 1, 2]) {
      const d = c.humanDuel(c.s.duels, seat)!;
      expect(d.a === seat || d.b === seat).toBe(true);
      expect(d.human).toBe(true);
      expect(c.opponentOf(d, seat)).not.toBe(seat);
    }
    c.player(1).champ = 2;
    c.crown(0);
    expect(c.player(0).prizes!.left).toBe(3);
    expect(c.player(1).prizes!.left).toBe(2);
    expect(c.player(2).prizesDone).toBe(true); // no champion points: nothing to open
    expect(c.s.phase).toBe('reward');
    for (let k = 0; k < 3; k++) expect(c.openPrize('Peaks', 0)).not.toBeNull();
    c.finishPrizes(0);
    expect(c.s.phase).toBe('reward'); // Bo still has packs
    c.openPrize('Vast', 1); c.openPrize('Vast', 1); c.finishPrizes(1);
    expect(c.s.phase).toBe('over');
  });
  it('lets a player who has lost cards below 20 still fight, and counts every card they own as a full deck', () => {
    const c = three();
    while (c.s.phase === 'draft') for (const seat of [0, 1, 2]) c.draftPick(0, seat);
    const p = c.player(0);
    c.setBuild(0, autoBuild(p.deck));
    expect(c.deckReady(0)).toBe(true);
    // A wager lost mid-run takes a card from the deck: 19 cards can still fight a wild husk.
    c.setBuild(0, p.build.slice(1));
    expect(c.deckReady(0)).toBe(false);
    expect(c.canFight(0)).toBe(true);
    // With fewer than 20 cards owned, all of them is a full deck.
    p.deck = p.deck.slice(0, 15);
    c.setBuild(0, [...p.deck]);
    expect(c.deckReady(0)).toBe(true);
    c.setBuild(0, []);
    expect(c.canFight(0)).toBe(false);
  });
  it("lets a player challenge another player's shade in the same scene, once a run, for empowerment: 2 soul earns 1, each 2 more earns 2", () => {
    const c = three();
    while (c.s.phase === 'draft') for (const seat of [0, 1, 2]) c.draftPick(0, seat);
    for (const seat of [0, 1, 2]) { c.setBuild(seat, autoBuild(c.player(seat).deck)); c.finishBuild(seat); }
    c.chooseRegion(0, 'Peaks'); c.chooseRegion(1, 'Peaks'); c.chooseRegion(2, 'Vast');
    const ana = c.player(0), bo = c.player(1);
    ana.soul = 10;
    expect(c.cannotChallenge(0, 2, 3)).toMatch(/not here/); // Cy is in another region
    expect(c.cannotChallenge(0, 1, 1)).toMatch(/at least 2/);
    expect(c.cannotChallenge(0, 1, 11)).toMatch(/that much/);
    const boSkill = bo.skill, boSoul = bo.soul;
    const b = c.startChallenge(0, 1, 7)!;
    expect(b.deck).toEqual(bo.build); // the shade fights with Bo's own deck
    expect(c.cannotChallenge(0, 1, 3)).toMatch(/already challenged/);
    const skill = ana.skill;
    c.endChallenge(0, 1, 7, true);
    expect(ana.skill).toBe(skill + 5); // 7 soul rounds down to 6: five empowerments
    expect([1, 2, 3, 4, 6, 8].map(challengeGain)).toEqual([0, 1, 1, 3, 5, 7]);
    expect(ana.soul).toBe(10); // a win keeps the wager
    expect(bo.skill).toBe(boSkill); expect(bo.soul).toBe(boSoul); // Bo risked nothing
    expect(bo.run!.log.at(-1)).toMatch(/challenged your shade and won/);
    // Bo challenges Ana back and loses: the wager is paid.
    bo.soul = 9;
    c.startChallenge(1, 0, 6);
    c.endChallenge(1, 0, 6, false);
    expect(bo.soul).toBe(3);
  });

  it('sends the bots out alongside a solo player, so their shades can be met and challenged', async () => {
    const c = Campaign.create({ players: 4, seed: 5, name: 'Ana', look: DEFAULT_LOOK });
    c.onPrize = () => {}; c.onFinished = () => {};
    while (c.s.phase === 'draft') c.draftPick(0, 0);
    c.setBuild(0, autoBuild(c.player(0).deck)); c.finishBuild(0);
    c.chooseRegion(0, 'Peaks');
    const settle = async () => { for (let i = 0; i < 200 && (c as unknown as { busy: Set<string> }).busy.has('walk'); i++) await new Promise((r) => setTimeout(r, 5)); };
    await settle();
    const bots = c.s.players.filter((p) => !p.human);
    expect(bots.every((b) => b.run && b.run.trail.length === 1)).toBe(true); // each bot has arrived in a region
    // Put a bot in Ana's scene: it can be challenged there, with its own deck.
    const bot = bots[0];
    bot.run!.scene = c.player(0).run!.scene;
    c.player(0).soul = 10;
    expect(c.cannotChallenge(0, bot.seat, 3)).toBeNull();
    expect(c.startChallenge(0, bot.seat, 3)!.deck).toEqual(c.deckFor(bot.seat));
    // Once a bot's run is over it has gone home.
    bot.run!.done = true;
    expect(c.cannotChallenge(0, bot.seat, 3)).toMatch(/not here/);
  });
});
