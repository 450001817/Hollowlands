import { describe, expect, it } from 'vitest';
import { Game } from '../game/engine';
import { HeuristicAgent } from '../game/bot';
import { actionFrom, choiceFor, answerFrom, flipLine, flipPos, viewFor } from './view';

const make = () => Game.create({ decks: [Array(20).fill('Drake'), Array(20).fill('Ogre')], names: ['Ana', 'Bo'], seed: 9, first: 0 }, [new HeuristicAgent(), new HeuristicAgent()]);

describe('online views', () => {
  it("hide the opponent's hand, both decks and the seed", async () => {
    const g = make();
    await g.startAction();
    for (const seat of [0, 1] as const) {
      const v = viewFor(g.s, seat);
      const me = v.players[0], them = v.players[1];
      // You are always player 0 in your own view, and see your own hand.
      expect(me.name).toBe(seat === 0 ? 'Ana' : 'Bo');
      expect(me.hand.every((i) => i.cardId === (seat === 0 ? 'Drake' : 'Ogre'))).toBe(true);
      expect(them.hand.length).toBe(g.hand(seat === 0 ? 1 : 0).length);
      expect(them.hand.every((i) => i.cardId === 'Hidden')).toBe(true);
      expect([...me.deck, ...them.deck].every((i) => i.cardId === 'Hidden')).toBe(true);
      expect(v.rng).toBe(0);
      // Nothing of the opponent's deck or hand leaks anywhere in the message.
      expect(JSON.stringify(v)).not.toContain(seat === 0 ? 'Ogre' : 'Drake');
    }
  });

  it('turn the board around for seat 1, so each player is at the bottom', async () => {
    const g = make();
    await g.startAction();
    await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'Drake' }, { r: 2, c: 0 }); });
    const v1 = viewFor(g.s, 1);
    const u = v1.units[0];
    expect(u.owner).toBe(1); // the server's player 0 is seat 1's opponent
    expect(u.pos).toEqual({ r: 0, c: 2 });
    expect(v1.active).toBe(1);
  });

  it('hide face-down hollows from the opponent only', async () => {
    const g = make();
    await g.startAction();
    await g.run(async () => { await g.summonCard(0, { iid: g.newIid(), cardId: 'Drake' }, { r: 2, c: 1 }, true); });
    expect(viewFor(g.s, 0).units[0].stack[0].cardId).toBe('Drake');
    expect(viewFor(g.s, 1).units[0].stack[0].cardId).toBe('Hidden');
  });

  it('turn positions, lines, prompts, answers and actions back exactly', () => {
    for (let r = -1; r <= 3; r++) for (let c = 0; c < 3; c++) expect(flipPos(flipPos({ r, c }))).toEqual({ r, c });
    for (let t = 0; t < 6; t++) expect(flipLine(flipLine(t))).toBe(t);
    const choice = { kind: 'space' as const, text: 'where', options: [{ r: 0, c: 0 }, { r: 2, c: 1 }] };
    const seen = choiceFor(choice, 1);
    expect(seen.kind === 'space' && seen.options).toEqual([{ r: 2, c: 2 }, { r: 0, c: 1 }]);
    expect(answerFrom(choice, { r: 2, c: 2 }, 1)).toEqual({ r: 0, c: 0 });
    expect(actionFrom({ kind: 'move', uid: 4, dest: { r: 1, c: 0 } }, 1)).toEqual({ kind: 'move', uid: 4, dest: { r: 1, c: 2 } });
    expect(actionFrom({ kind: 'cast', iid: 3, target: 0, line: true }, 1)).toEqual({ kind: 'cast', iid: 3, target: 2, line: true });
    expect(actionFrom({ kind: 'cast', iid: 3, target: 17 }, 1)).toEqual({ kind: 'cast', iid: 3, target: 17 }); // a hollow's id
  });
});
