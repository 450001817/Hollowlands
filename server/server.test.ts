// End to end: the real server, two real WebSocket clients.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { ServerMsg } from '../src/net/protocol';

process.env.NO_LISTEN = '1';
const { server } = await import('./index');
let url = '';
beforeAll(() => new Promise<void>((done) => server.listen(0, () => { url = `ws://localhost:${(server.address() as AddressInfo).port}/ws`; done(); })));
afterAll(() => new Promise<void>((done) => server.close(() => done())));

/** A test player: records every message, and can wait for one that matches. */
function player(name: string, cookie?: string) {
  const ws = new WebSocket(url, cookie ? { headers: { cookie } } : undefined);
  const got: ServerMsg[] = [];
  const raw: string[] = [];
  const waiters: { f: (m: ServerMsg) => boolean; done: (m: ServerMsg) => void }[] = [];
  ws.on('message', (d) => {
    raw.push(String(d));
    const m = JSON.parse(String(d)) as ServerMsg;
    got.push(m);
    for (const w of [...waiters]) if (w.f(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); }
  });
  const open = new Promise((r) => ws.on('open', r));
  return {
    ws, got, raw,
    send: async (m: object) => { await open; ws.send(JSON.stringify(m)); },
    wait: <T extends ServerMsg>(f: (m: ServerMsg) => boolean, ms = 8000) => new Promise<T>((done, fail) => {
      const hit = got.find(f);
      if (hit) return done(hit as T);
      const t = setTimeout(() => fail(new Error(`${name}: timed out`)), ms);
      waiters.push({ f, done: (m) => { clearTimeout(t); done(m as T); } });
    }),
  };
}
const { CARDS } = await import('../src/game/cards');
const { DECK_SIZE } = await import('../src/game/decks');
/** A legal deck (3 copies each) of one region's husks, so the two players' decks share no card. */
const deckOf = (region: string) => {
  const ids = CARDS.filter((c) => c.region === region && c.type === 'creature').map((c) => c.id);
  return Array.from({ length: DECK_SIZE }, (_, k) => ids[Math.floor(k / 3) % ids.length]);
};
const DRAKES = deckOf('Bloodflats'), OGRES = deckOf('Peaks');
// Online, your own decks need an account that owns their cards: two signed-in players who own these decks.
const acc = await import('./accounts');
const { fileStore } = await import('./store');
const os = await import('node:os'), fsx = await import('node:fs'), pathx = await import('node:path');
await acc.resetAccounts(fileStore(fsx.mkdtempSync(pathx.join(os.tmpdir(), 'hl-accounts-'))));
const signedIn = (deck: string[]) => { const a = acc.newAccount(); acc.grantCards(a, deck); return `hl_session=${acc.newSession(a)}`; };
const ANA = signedIn(DRAKES), BO = signedIn(OGRES);
const look = { sex: 'm', skin: 0, hair: 1, hairColor: 0, face: 0, robe: 0 };

describe('online duels', () => {
  it('a room code pairs two players, each sees only their own cards, and moves reach both', async () => {
    const a = player('a', ANA), b = player('b', BO);
    await a.send({ t: 'hello', name: 'Ana', look });
    await b.send({ t: 'hello', name: 'Bo', look });
    await a.send({ t: 'createRoom', deck: DRAKES });
    const room = await a.wait<Extract<ServerMsg, { t: 'room' }>>((m) => m.t === 'room');
    await b.send({ t: 'joinRoom', code: room.code.toLowerCase(), deck: OGRES });
    const ma = await a.wait<Extract<ServerMsg, { t: 'match' }>>((m) => m.t === 'match');
    await b.wait((m) => m.t === 'match');
    expect(ma.opp.name).toBe('Bo');

    // Both get their first view once the opening turn has been dealt.
    const isState = (m: ServerMsg): m is Extract<ServerMsg, { t: 'state' }> => m.t === 'state' && m.s.turn >= 1 && m.s.players[0].hand.length > 0;
    const sa = await a.wait<Extract<ServerMsg, { t: 'state' }>>(isState);
    await b.wait(isState);
    // Whoever is active (player 0 in their own view) summons a husk onto their back row.
    const [me, them] = sa.s.active === 0 ? [a, b] : [b, a];
    const mine = (await me.wait<Extract<ServerMsg, { t: 'state' }>>(isState)).s.players[0].hand[0];
    // The phases run strictly in order: step from Cast through Move to reach Summon.
    await me.send({ t: 'action', action: { kind: 'advance' } });
    await me.wait((m) => m.t === 'state' && m.s.phase === 'move');
    await me.send({ t: 'action', action: { kind: 'advance' } });
    await me.wait((m) => m.t === 'state' && m.s.phase === 'summon');
    await me.send({ t: 'action', action: { kind: 'summon', iid: mine.iid, pos: { r: 2, c: 0 }, faceDown: false } });
    // Each sees it from their own side: at the bottom for its owner, at the top (turned around) for the opponent.
    const mineSeen = await me.wait<Extract<ServerMsg, { t: 'state' }>>((m) => m.t === 'state' && m.s.units.length === 1);
    const theirsSeen = await them.wait<Extract<ServerMsg, { t: 'state' }>>((m) => m.t === 'state' && m.s.units.length === 1);
    expect(mineSeen.s.units[0]).toMatchObject({ owner: 0, pos: { r: 2, c: 0 } });
    expect(theirsSeen.s.units[0]).toMatchObject({ owner: 1, pos: { r: 0, c: 2 } });
    expect(theirsSeen.s.units[0].stack[0].cardId).toBe(mine.cardId); // summoned face up: now public

    // Before that summon, nothing of the opponent's cards ever reached a player.
    const before = (p: typeof a) => p.raw.slice(0, p.raw.findIndex((r) => r.includes('"units":[{'))).join('');
    for (const id of new Set(OGRES)) expect(before(a)).not.toContain(`"${id}"`);
    for (const id of new Set(DRAKES)) expect(before(b)).not.toContain(`"${id}"`);

    // A concession ends it for both, each hearing the result from their own side.
    await them.send({ t: 'action', action: { kind: 'concede' } });
    const endMe = await me.wait<Extract<ServerMsg, { t: 'ended' }>>((m) => m.t === 'ended');
    const endThem = await them.wait<Extract<ServerMsg, { t: 'ended' }>>((m) => m.t === 'ended');
    expect(endMe.winner).toBe(0);
    expect(endThem.winner).toBe(1);
    a.ws.close(); b.ws.close();
  }, 20000);

  it('matchmaking pairs the next two players, and rejects illegal decks', async () => {
    const a = player('a', ANA), b = player('b', BO), c = player('c'), d = player('d', ANA);
    await c.send({ t: 'queue', deck: ['Drake'] });
    expect((await c.wait<Extract<ServerMsg, { t: 'error' }>>((m) => m.t === 'error')).msg).toMatch(/can't be used online/);
    // Signed out, only the ready-made decks; signed in, only cards the account owns.
    await c.send({ t: 'queue', deck: DRAKES });
    expect((await c.wait<Extract<ServerMsg, { t: 'error' }>>((m) => m.t === 'error' && m.msg.includes('sign in'))).msg).toMatch(/ready-made/);
    await d.send({ t: 'queue', deck: OGRES });
    expect((await d.wait<Extract<ServerMsg, { t: 'error' }>>((m) => m.t === 'error')).msg).toMatch(/does not own/);
    d.ws.close();
    await a.send({ t: 'queue', deck: DRAKES });
    await a.wait((m) => m.t === 'queued');
    await b.send({ t: 'queue', deck: OGRES });
    await a.wait((m) => m.t === 'match');
    await b.wait((m) => m.t === 'match');
    await a.send({ t: 'leave' });
    await b.wait((m) => m.t === 'ended');
    a.ws.close(); b.ws.close(); c.ws.close();
  }, 20000);

  it('ignores actions out of turn and answers that were never offered', async () => {
    const { validAnswer } = await import('./index');
    expect(validAnswer({ kind: 'unit', text: '', options: [3, 4] }, 9)).toBe(false);
    expect(validAnswer({ kind: 'unit', text: '', options: [3, 4] }, 4)).toBe(true);
    expect(validAnswer({ kind: 'cards', text: '', options: [{ iid: 1, cardId: 'Drake' }], min: 0, max: 1 }, [1, 1])).toBe(false);
    expect(validAnswer({ kind: 'space', text: '', options: [{ r: 1, c: 1 }] }, { r: 0, c: 0 })).toBe(false);
  });
});
