// Accounts: Google sign-in checking, sessions over HTTP and the WebSocket, an account's records, and solo games run on
// the server and saved to the account.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import type { ServerMsg } from '../src/net/protocol';

process.env.NO_LISTEN = '1';
process.env.QUIET = '1';
process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.ADMIN_EMAILS = 'boss@example.com, other@example.com';
const { server } = await import('./index');
const acc = await import('./accounts');
const { fileStore } = await import('./store');
const { soloGames, games } = await import('./game-host');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-acc-'));
await acc.resetAccounts(fileStore(dir));

// A stand-in for Google: our own RSA key, published the way Google publishes its keys.
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
acc.setGoogleKeys([{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }]);
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
function token(claims: object, key = privateKey, kid = 'k1') {
  const head = b64({ alg: 'RS256', kid }), body = b64({ iss: 'https://accounts.google.com', aud: process.env.GOOGLE_CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600, ...claims });
  return `${head}.${body}.${crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`;
}

let base = '';
beforeAll(() => new Promise<void>((done) => server.listen(0, () => { base = `localhost:${(server.address() as AddressInfo).port}`; done(); })));
afterAll(() => new Promise<void>((done) => server.close(() => done())));
const post = (p: string, body: object, cookie = '') => fetch(`http://${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) });

describe('Google sign-in', () => {
  it('accepts only tokens Google signed for this game, and keeps one account per Google user', async () => {
    const a = await acc.googleLogin(token({ sub: 'g-1' }));
    const again = await acc.googleLogin(token({ sub: 'g-1' }));
    expect(again.account.id).toBe(a.account.id);
    expect(again.fresh).toBe(false);
    expect((await acc.googleLogin(token({ sub: 'g-2' }))).account.id).not.toBe(a.account.id);
    const forger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
    await expect(acc.googleLogin(token({ sub: 'g-1' }, forger))).rejects.toThrow(/verified/);
    await expect(acc.googleLogin(token({ sub: 'g-1', aud: 'someone-else' }))).rejects.toThrow(/different site/);
    await expect(acc.googleLogin(token({ sub: 'g-1', exp: 1 }))).rejects.toThrow(/expired/);
    await expect(acc.googleLogin(token({ sub: 'g-1', iss: 'evil.example' }))).rejects.toThrow(/Google/);
    // Google's id is never stored as is.
    await acc.flushAccounts();
    expect(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8')).not.toContain('g-1');
  });
});

describe('an account over HTTP', () => {
  it('signs in with a cookie, saves only its own records, and takes a browser\'s records once', async () => {
    const r = await post('/api/auth/google', { credential: token({ sub: 'http-1' }) });
    expect(r.status).toBe(200);
    const cookie = r.headers.get('set-cookie')!.split(';')[0];
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/);
    expect(((await r.json()) as { fresh: boolean }).fresh).toBe(true);

    const profile = JSON.stringify({ name: 'Ana', look: { sex: 'f' }, loreSeen: true });
    expect((await post('/api/import', { data: { 'hollowlands.profile.v2': profile, 'hollowlands.collection.v2': '{"Drake":99}' } }, cookie)).status).toBe(200);
    let me = ((await (await fetch(`http://${base}/api/me`, { headers: { cookie } })).json()) as { me: { data: Record<string, string>; collection: object } }).me;
    expect(me.data['hollowlands.profile.v2']).toBe(profile);
    expect(me.collection).toEqual({}); // cards can't be brought in from a browser
    // Importing again never overwrites what the account has.
    await post('/api/import', { data: { 'hollowlands.profile.v2': '{"name":"Other"}' } }, cookie);
    expect((await post('/api/data', { key: 'hollowlands.collection.v2', value: '{}' }, cookie)).status).toBe(400);
    expect((await post('/api/data', { key: 'hollowlands.decks.v2', value: '[]' })).status).toBe(401);
    await post('/api/data', { key: 'hollowlands.decks.v2', value: '[{"id":"d","name":"Mine","cards":[]}]' }, cookie);
    me = ((await (await fetch(`http://${base}/api/me`, { headers: { cookie } })).json()) as typeof me & object as never as { me: typeof me }).me;
    expect(me.data['hollowlands.profile.v2']).toBe(profile);
    expect(me.data['hollowlands.decks.v2']).toContain('Mine');
    // Another site's page can't use the session.
    expect((await fetch(`http://${base}/api/data`, { method: 'POST', headers: { cookie, origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(400);

    await post('/api/signout', {}, cookie);
    expect(((await (await fetch(`http://${base}/api/me`, { headers: { cookie } })).json()) as { me: unknown }).me).toBeNull();
  });
});

describe('dev tools', () => {
  it('only admins (by Google email, checked at sign-in) can put an account into dev test mode, which unlocks the whole pool', async () => {
    const boss = await acc.googleLogin(token({ sub: 'boss', email: 'Boss@Example.com', email_verified: true }));
    expect(boss.account.admin).toBe(true);
    const fake = await acc.googleLogin(token({ sub: 'fake', email: 'boss@example.com', email_verified: false }));
    expect(fake.account.admin).toBeFalsy();
    const bossCookie = `hl_session=${boss.session}`;

    // A tester with a name and no cards.
    const t = acc.newAccount();
    acc.setData(t, 'hollowlands.profile.v2', JSON.stringify({ name: 'Metagamer', look: {}, loreSeen: true }));
    const { CARDS } = await import('../src/game/cards');
    const { DECK_SIZE } = await import('../src/game/decks');
    const ids = CARDS.filter((c) => c.type === 'creature').map((c) => c.id);
    const anyDeck = Array.from({ length: DECK_SIZE }, (_, k) => ids[Math.floor(k / 3)]);
    expect(acc.canPlayDeck(t, anyDeck)).toBe(false);

    // Not an admin: refused.
    const plain = `hl_session=${acc.newSession(t)}`;
    expect((await fetch(`http://${base}/api/admin/find?q=meta`, { headers: { cookie: plain } })).status).toBe(403);
    expect((await post('/api/admin/devtest', { id: t.id, on: true }, plain)).status).toBe(403);

    // The admin finds them by name and turns dev test mode on.
    const found = (await (await fetch(`http://${base}/api/admin/find?q=META`, { headers: { cookie: bossCookie } })).json()) as { accounts: { id: string; name: string }[] };
    expect(found.accounts.map((a) => a.name)).toEqual(['Metagamer']);
    expect((await post('/api/admin/devtest', { id: t.id, on: true }, bossCookie)).status).toBe(200);
    expect(acc.canPlayDeck(t, anyDeck)).toBe(true);
    const view = acc.meView(t);
    expect(view.devTest).toBe(true);
    expect(Object.keys(view.collection).length).toBe(CARDS.filter((c) => c.type !== 'starter').length);
    expect(Object.entries(view.collection).every(([id, n]) => n === (CARDS.find((c) => c.id === id)!.legendary ? 1 : 3))).toBe(true); // Legendaries: 1
    expect(t.collection).toEqual({}); // the real collection is untouched
    expect(acc.meView(boss.account).admin).toBe(true);

    // Off again: back to their own cards.
    await post('/api/admin/devtest', { id: t.id, on: false }, bossCookie);
    expect(acc.canPlayDeck(t, anyDeck)).toBe(false);
  });
});

describe('solo games on the server', () => {
  function player(cookie: string) {
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    const got: ServerMsg[] = [];
    const waiters: { f: (m: ServerMsg) => boolean; done: (m: ServerMsg) => void }[] = [];
    ws.on('message', (d) => { const m = JSON.parse(String(d)) as ServerMsg; got.push(m); for (const w of [...waiters]) if (w.f(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); } });
    const open = new Promise((r) => ws.on('open', r));
    return {
      ws,
      send: async (m: object) => { await open; ws.send(JSON.stringify(m)); },
      wait: <T extends ServerMsg>(f: (m: ServerMsg) => boolean, ms = 10000) => new Promise<T>((done, fail) => {
        const hit = [...got].reverse().find(f);
        if (hit) return done(hit as T);
        const t = setTimeout(() => fail(new Error('timed out; got ' + got.map((x) => x.t + (x.t === 'game' ? ':' + x.view.phase + JSON.stringify(x.view.draft?.picks.map((q) => q.length)) + JSON.stringify(x.view.draft?.chosen) : x.t === 'error' ? ':' + x.msg : '')).join(','))), ms);
        waiters.push({ f, done: (m) => { clearTimeout(t); done(m as T); } });
      }),
    };
  }
  const look = { sex: 'm', skin: 0, hair: 1, hairColor: 0, face: 0, robe: 0 };
  type Game = Extract<ServerMsg, { t: 'game' }>;

  it('needs an account, runs with no clocks, is saved as it goes, and picks up again after being put away', async () => {
    const out = player('');
    await out.send({ t: 'soloGame', seats: 4 });
    expect((await out.wait<Extract<ServerMsg, { t: 'error' }>>((m) => m.t === 'error')).msg).toMatch(/Sign in/);
    out.ws.close();

    const a = acc.newAccount();
    const cookie = `hl_session=${acc.newSession(a)}`;
    const p = player(cookie);
    await p.send({ t: 'hello', name: 'Ana', look });
    await p.send({ t: 'soloGame', seats: 4 });
    const g = await p.wait<Game>((m) => m.t === 'game' && m.view.phase === 'draft');
    expect(g.solo).toBe(true);
    expect(g.timer).toBeNull(); // no clock on a solo game
    expect(g.view.players.map((x) => x.human)).toEqual([true, false, false, false]);
    await p.send({ t: 'gameAction', action: { fn: 'draftPick', idx: 0 } });
    await p.wait<Game>((m) => m.t === 'game' && (m.view.draft?.picks[0].length ?? 0) === 1);

    // Put away (as after 15 idle minutes): the game is saved, then picked up again from the save.
    soloGames.get(a.id)!.putAway();
    expect(soloGames.has(a.id)).toBe(false);
    expect(acc.loadSolo(a)).toContain('"phase":"draft"');
    await p.send({ t: 'resumeSolo' });
    const back = await p.wait<Game>((m) => m.t === 'game' && m.gameId !== g.gameId);
    expect(back.view.draft!.picks[0]).toHaveLength(1);
    expect(games.has(back.gameId)).toBe(true);

    // Prize packs opened in a server game join the account's collection (and the browser is told).
    const host = soloGames.get(a.id)!;
    host.c.s.phase = 'reward';
    host.c.player(0).prizes = { left: 1, opened: [], champ: false } as never;
    const pack = host.c.openPrize('Bloodflats', 0)!;
    expect(Object.values(a.collection).reduce((x, y) => x + y, 0)).toBe(pack.cards.length);
    const told = await p.wait<Extract<ServerMsg, { t: 'account' }>>((m) => m.t === 'account');
    expect(told.me.collection).toEqual(a.collection);

    // Giving it up clears the save.
    await p.send({ t: 'abandonSolo' });
    await p.wait((m) => m.t === 'account' && !m.me.hasSolo);
    expect(acc.loadSolo(a)).toBeNull();
    expect(soloGames.has(a.id)).toBe(false);
    p.ws.close();
  }, 30000);
});

describe('the market', () => {
  it('sells today\'s stock and packs for Pure Soul, once per card, and dissolves extra copies into Pure Soul', async () => {
    const { marketDay, stockOf, priceOf, packSetsOf, PACK_PRICE, dissolveValue } = await import('../src/market/market');
    const r = await post('/api/auth/google', { credential: token({ sub: 'market-1' }) });
    const cookie = r.headers.get('set-cookie')!.split(';')[0];
    const me = await acc.googleLogin(token({ sub: 'market-1' }));
    const a = me.account;
    const day = marketDay(), stock = stockOf(day);

    // Nothing to spend yet.
    expect((await post('/api/market/buy', { day, slot: 0 }, cookie)).status).toBe(400);
    // Signed out: no shopping.
    expect((await post('/api/market/buy', { day, slot: 0 })).status).toBe(401);

    // A 4th copy of a card dissolves into half its price.
    const id = stock[0];
    acc.grantCards(a, [id, id, id]);
    const extra = acc.grantCards(a, [id]);
    expect(extra.dissolved).toEqual([0]);
    expect(a.collection[id]).toBe(3);
    expect(a.pureSoul).toBe(dissolveValue(id));

    a.pureSoul = 2000;
    // Already a full playset: can't buy it.
    expect((await post('/api/market/buy', { day, slot: 0 }, cookie)).status).toBe(400);
    const res = await post('/api/market/buy', { day, slot: 1 }, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { card: string; me: { pureSoul: number; market: { bought: number[] } } };
    expect(body.card).toBe(stock[1]);
    expect(body.me.pureSoul).toBe(2000 - priceOf(stock[1]));
    expect(body.me.market.bought).toEqual([1]);
    // Once per slot per day; yesterday's stall is closed.
    expect((await post('/api/market/buy', { day, slot: 1 }, cookie)).status).toBe(400);
    expect((await post('/api/market/buy', { day: day - 1, slot: 2 }, cookie)).status).toBe(400);

    // Packs: the merchant's region or the Acropolis, 3 cards, 75 Pure Soul.
    const before = a.pureSoul!;
    const p = await post('/api/market/pack', { day, set: packSetsOf(day)[0] }, cookie);
    expect(p.status).toBe(200);
    const pack = ((await p.json()) as { pack: { cards: string[]; set: string } }).pack;
    expect(pack.cards).toHaveLength(3);
    expect(a.pureSoul).toBeGreaterThanOrEqual(before - PACK_PRICE);
    const wrong = (['Bloodflats', 'DarkForest', 'Peaks', 'Vast'] as const).find((s) => !packSetsOf(day).includes(s))!;
    expect((await post('/api/market/pack', { day, set: wrong }, cookie)).status).toBe(400);
  });
});
