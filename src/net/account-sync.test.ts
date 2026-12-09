import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountView } from './protocol';

// A browser's storage and the game server's account records, faked.
class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
}
let server: AccountView;
let down = false;
const posts: string[] = [];
function fakeFetch(url: string, init?: RequestInit) {
  if (down) return Promise.reject(new TypeError('offline'));
  const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  if (url === 'api/data') {
    const { key, value } = JSON.parse(String(init!.body));
    posts.push(key);
    if (value === null) delete server.data[key]; else server.data[key] = value;
    return ok({ me: structuredClone(server) });
  }
  if (url === 'api/me') return ok({ me: structuredClone(server) });
  return Promise.resolve(new Response('{}', { status: 404 }));
}

const PROFILE = 'hollowlands.profile.v2', DECKS = 'hollowlands.decks.v2';
const deck = (id: string, name: string, cards: string[]) => ({ id, name, cards });

async function load() {
  vi.resetModules();
  const storage = await import('../storage');
  const account = await import('./account');
  storage.setAccount(structuredClone(server));
  return { storage, account };
}

describe('account sync', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new MemStorage());
    vi.stubGlobal('fetch', vi.fn(fakeFetch));
    server = { id: 'acct1', data: {}, collection: {}, hasSolo: false };
    down = false;
    posts.length = 0;
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('signing in to an account that already exists brings along the Soul Mage and decks made while signed out', async () => {
    server.data[DECKS] = JSON.stringify([deck('a', 'Account deck', ['Drake'])]);
    localStorage.setItem(PROFILE, JSON.stringify({ name: 'Mira', look: { sex: 'f' }, loreSeen: true }));
    localStorage.setItem(DECKS, JSON.stringify([deck('b', 'Browser deck', ['Ogre']), deck('c', 'Account deck', ['Drake'])]));
    const { account, storage } = await load();
    await account.mergeLocal();
    expect(JSON.parse(server.data[PROFILE]).name).toBe('Mira');
    expect(JSON.parse(server.data[DECKS]).map((d: { name: string }) => d.name)).toEqual(['Account deck', 'Browser deck']); // the copy isn't doubled
    expect(JSON.parse(storage.readItem(DECKS)!)).toHaveLength(2); // and the page reads the merged list
  });

  it("an account's own Soul Mage wins, and decks are brought over once (a deck deleted later stays deleted)", async () => {
    server.data[PROFILE] = JSON.stringify({ name: 'Account mage', look: {}, loreSeen: true });
    localStorage.setItem(PROFILE, JSON.stringify({ name: 'Browser mage', look: {}, loreSeen: true }));
    localStorage.setItem(DECKS, JSON.stringify([deck('b', 'Browser deck', ['Ogre'])]));
    let { account } = await load();
    await account.mergeLocal();
    expect(JSON.parse(server.data[PROFILE]).name).toBe('Account mage');
    server.data[DECKS] = '[]'; // deleted on another device
    ({ account } = await load());
    await account.mergeLocal();
    expect(server.data[DECKS]).toBe('[]');
  });

  it("a save that can't reach the server is kept and sent again, and the trouble is reported meanwhile", async () => {
    vi.useFakeTimers();
    const { storage } = await load();
    down = true;
    storage.writeItem(DECKS, JSON.stringify([deck('x', 'New deck', ['Drake'])]));
    await vi.advanceTimersByTimeAsync(700);
    expect(storage.saveTrouble()).toBe('retrying');
    expect(server.data[DECKS]).toBeUndefined();
    down = false;
    await vi.advanceTimersByTimeAsync(5100);
    expect(JSON.parse(server.data[DECKS])[0].name).toBe('New deck');
    expect(storage.saveTrouble()).toBe(null);
  });
});
