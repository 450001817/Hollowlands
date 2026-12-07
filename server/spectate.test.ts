// Spectating: another player in the game watches a match, seeing only what is public.
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMsg } from '../src/net/protocol';
import { HIDDEN_CARD } from '../src/game/cards';
import { Campaign } from '../src/campaign/campaign';
import { DEFAULT_LOOK } from '../src/campaign/profile';
import type { Client } from './common';

process.env.QUIET = '1';
const { NetMatch } = await import('./match');

/** A connected browser that only records what it's sent. */
function fakeClient(name: string) {
  const got: ServerMsg[] = [];
  const c: Client = { ws: { readyState: WebSocket.OPEN, send: (d: string) => got.push(JSON.parse(d)) } as unknown as WebSocket, name, look: DEFAULT_LOOK };
  return { c, got };
}
const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

describe('spectating', () => {
  it('a watcher sees the match from the first side, with both hands hidden, and hears when it ends', async () => {
    const deck = Array(20).fill('Drake');
    const m = new NetMatch({ seats: ['bot', 'bot'], decks: [deck, deck], names: ['Ann', 'Bo'], looks: [DEFAULT_LOOK, DEFAULT_LOOK], extras: [{ title: 'Round 1 champion duel: Ann vs Bo' }, {}] });
    const { c, got } = fakeClient('Cy');
    expect(m.watch(c)).toBe(true);
    expect(c.watching).toBe(m);
    expect(got[0]).toMatchObject({ t: 'watchStart', matchId: m.id, title: 'Round 1 champion duel: Ann vs Bo' });
    await until(() => got.some((x) => x.t === 'watchState' && x.s.players[0].hand.length > 0));
    const st = got.filter((x): x is Extract<ServerMsg, { t: 'watchState' }> => x.t === 'watchState').pop()!;
    expect(st.s.players.map((p) => p.name)).toEqual(['Ann', 'Bo']);
    for (const p of st.s.players) expect([...p.hand, ...p.spells, ...p.deck].every((i) => i.cardId === HIDDEN_CARD.id)).toBe(true);
    m.g.concede(0); m.flush();
    await until(() => got.some((x) => x.t === 'watchEnded'));
    expect(got.find((x) => x.t === 'watchEnded')).toMatchObject({ winner: 1 });
    expect(c.watching).toBeUndefined();
  });

  it('a player may only watch once their deck is ready, or their own duel is over', () => {
    const c = Campaign.create({ players: 4, humans: [{ name: 'Ann' }, { name: 'Bo' }] });
    const me = c.player(0);
    c.s.phase = 'prep';
    expect(c.canSpectate(0)).toBe(false); // still building
    me.ready = true;
    expect(c.canSpectate(0)).toBe(true);
    c.s.phase = 'duels';
    c.s.duels = [{ a: 0, b: 2, winner: null, human: true }, { a: 1, b: 3, winner: null, human: true }];
    expect(c.canSpectate(0)).toBe(false); // your own duel is still to be fought
    c.s.duels[0].winner = 0;
    expect(c.canSpectate(0)).toBe(true);
  });
});
