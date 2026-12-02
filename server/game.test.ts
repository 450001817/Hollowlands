// End to end: a full online game on the real server, with two players connected over WebSockets.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { ServerMsg } from '../src/net/protocol';
import { autoBuild } from '../src/campaign/campaign';

process.env.NO_LISTEN = '1';
process.env.QUIET = '1';
const { server, timing } = await import('./index');
// Short clocks, so a test can watch them run out.
timing.action = 400; timing.build = 1500; timing.tick = 50; timing.afterDuels = 50;
let url = '';
beforeAll(() => new Promise<void>((done) => server.listen(0, () => { url = `ws://localhost:${(server.address() as AddressInfo).port}/ws`; done(); })));
afterAll(() => new Promise<void>((done) => server.close(() => done())));

type Game = Extract<ServerMsg, { t: 'game' }>;
function player(name: string) {
  const ws = new WebSocket(url);
  const got: ServerMsg[] = [];
  let latest: Game | null = null;
  const waiters: { f: (m: ServerMsg) => boolean; done: (m: ServerMsg) => void }[] = [];
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as ServerMsg;
    got.push(m);
    if (m.t === 'game') latest = m;
    for (const w of [...waiters]) if (w.f(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); }
  });
  const open = new Promise((r) => ws.on('open', r));
  const send = async (m: object) => { await open; ws.send(JSON.stringify(m)); };
  return {
    ws, got, send,
    get game() { return latest!; },
    act: (action: object) => send({ t: 'gameAction', action }),
    wait: <T extends ServerMsg>(f: (m: ServerMsg) => boolean, ms = 15000) => new Promise<T>((done, fail) => {
      const hit = [...got].reverse().find(f);
      if (hit) return done(hit as T);
      const t = setTimeout(() => fail(new Error(`${name}: timed out`)), ms);
      waiters.push({ f, done: (m) => { clearTimeout(t); done(m as T); } });
    }),
    /** Wait for a game view that satisfies `f` (checking the latest first). */
    until: (f: (g: Game) => boolean, ms = 15000) => new Promise<Game>((done, fail) => {
      if (latest && f(latest)) return done(latest);
      const t = setTimeout(() => fail(new Error(`${name}: view never matched (phase ${latest?.view.phase})`)), ms);
      waiters.push({ f: (m) => m.t === 'game' && f(m), done: (m) => { clearTimeout(t); done(m as Game); } });
    }),
  };
}
const look = { sex: 'm', skin: 0, hair: 1, hairColor: 0, face: 0, robe: 0 };

describe('online games', () => {
  it('gathers players, keeps their cards private, waits for every pick, and lets a bot replace an absent player', async () => {
    const a = player('a'), b = player('b');
    await a.send({ t: 'hello', name: 'Ana', look });
    await b.send({ t: 'hello', name: 'Bo', look });
    await a.send({ t: 'hostGame', seats: 4 });
    const lob = await a.wait<Extract<ServerMsg, { t: 'lobby' }>>((m) => m.t === 'lobby' && !!m.lobby);
    await b.send({ t: 'joinGame', code: lob.lobby!.code });
    await a.wait((m) => m.t === 'lobby' && m.lobby?.members.length === 2);
    await b.send({ t: 'startGame' }); // only the host can start
    await a.send({ t: 'startGame' });
    const ga = await a.until((g) => g.view.phase === 'draft');
    const gb = await b.until((g) => g.view.phase === 'draft');
    expect([ga.me, gb.me]).toEqual([0, 1]);
    expect(ga.view.players.map((p) => p.human)).toEqual([true, true, false, false]);
    expect(ga.view.seed).toBe(0);
    // Each sees their own pack; everyone else's is hidden.
    expect(ga.view.draft!.packs[0].every((id) => id !== 'Hidden')).toBe(true);
    expect(ga.view.draft!.packs[1].every((id) => id === 'Hidden')).toBe(true);
    expect(gb.view.draft!.packs[1].every((id) => id !== 'Hidden')).toBe(true);

    // Ana picks; nothing passes until Bo has picked too.
    await a.act({ fn: 'draftPick', idx: 0 });
    const waiting = await a.until((g) => g.view.draft!.chosen![0] === 0);
    expect(waiting.view.draft!.picks[0]).toHaveLength(0);
    await b.act({ fn: 'draftPick', idx: 1 });
    await a.until((g) => g.view.draft!.picks[0].length === 1);

    // Bo goes quiet. Ana keeps picking; each time Bo's clock runs out a bot picks for him, and after three strikes
    // a bot takes his seat for good.
    for (let k = 0; k < 4; k++) {
      const n = a.game.view.draft!.picks[0].length;
      await a.act({ fn: 'draftPick', idx: 0 });
      await a.until((g) => g.view.phase !== 'draft' || g.view.draft!.picks[0].length === n + 1);
    }
    const bAway = await b.until((g) => g.absent);
    expect(bAway.view.log.some((l) => l.includes('a bot takes their seat'))).toBe(true);

    // Ana drafts on alone (Bo's seat picks at once now), builds, and her ready starts the first run.
    while (a.game.view.phase === 'draft') {
      const n = a.game.view.draft!.picks[0].length;
      await a.act({ fn: 'draftPick', idx: 0 });
      await a.until((g) => g.view.phase !== 'draft' || g.view.draft!.picks[0].length > n);
    }
    expect(a.game.view.phase).toBe('build');
    const mine = a.game.view.players[0].deck;
    await a.act({ fn: 'setBuild', cards: autoBuild(mine) });
    await a.act({ fn: 'finishBuild' });
    await a.until((g) => g.view.phase === 'region' || g.view.phase === 'explore');

    // A run, home early, and deck building: once she's ready and the bots are back, her champion duel begins as a
    // live match on the server.
    await a.act({ fn: 'chooseRegion', region: 'Peaks' });
    await a.until((g) => !!g.view.players[0].run);
    await a.act({ fn: 'returnHome' });
    await a.until((g) => g.view.phase === 'prep' || g.view.phase === 'duels');
    await a.act({ fn: 'finishBuild' });
    const duel = await a.wait<Extract<ServerMsg, { t: 'match' }>>((m) => m.t === 'match', 30000);
    expect(duel.title).toMatch(/champion duel/);
    // The opponent shows their own Soul Mage, never a copy of yours.
    const opp = a.game.view.players.find((p) => p.name === duel.opp.name)!;
    expect(duel.opp.look).toEqual(opp.look);
    expect(duel.you.look).toEqual(a.game.view.players[0].look);
    await a.send({ t: 'action', action: { kind: 'concede' } });
    a.ws.close(); b.ws.close();
  }, 90000);
});

describe('challenging a shade', () => {
  it("starts a match for the challenger only: a bot plays the challenged player's deck and they are never asked anything", async () => {
    const { GameHost } = await import('./game-host');
    const sent: [string, unknown][] = [];
    const fake = (name: string) => ({ ws: { readyState: WebSocket.OPEN, send: (d: string) => sent.push([name, JSON.parse(d)]) }, name, look }) as never;
    const ana = fake('Ana'), bo = fake('Bo');
    const host = new GameHost([ana, bo], 4);
    const c = host.c;
    while (c.s.phase === 'draft') for (const seat of [0, 1]) c.draftPick(0, seat);
    for (const seat of [0, 1]) { c.setBuild(seat, autoBuild(c.player(seat).deck)); c.finishBuild(seat); }
    c.chooseRegion(0, 'Vast'); c.chooseRegion(1, 'Vast');
    c.player(0).soul = 9;
    host.act(0, { fn: 'challenge', target: 1, wager: 6 });
    const m = host.battles.get(0)!;
    expect(m).toBeTruthy();
    expect(m.o.names).toEqual(['Ana', "Bo's shade"]);
    expect(m.bots).toEqual([false, true]);
    expect(m.o.extras?.[0]).toMatchObject({ souls: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(sent.some(([to, msg]) => to === 'Bo' && (msg as { t: string }).t === 'match')).toBe(false);
    expect(sent.some(([to, msg]) => to === 'Ana' && (msg as { t: string }).t === 'match')).toBe(true);
    // Ana concedes: she pays her wager; Bo is untouched.
    m.g.concede(0); m.flush();
    await new Promise((r) => setTimeout(r, 50));
    expect(host.battles.has(0)).toBe(false);
    expect(c.player(0).soul).toBe(3);
    host.end();
  });
});
