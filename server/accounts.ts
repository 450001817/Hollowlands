// Player accounts: Google sign-in, sessions, and what each account owns.
//
// Sign-in works like the Everglades server: the browser gets an ID token from Google, and the server checks it against
// Google's public keys (no client secret, no libraries). Only Google's anonymous user id is kept; never a name or email.
//
// What an account holds:
//  * collection: the cards it owns. Only the server ever adds to it (prize packs from games the server ran), so it
//    can't be faked from a browser.
//  * data: the player's own settings, which the browser reads and writes freely: their profile (name and look), their
//    decks and their career record. (A deck is checked against the collection whenever it's used online.)
//  * a solo game in progress (the server runs it, so its prizes are real), saved in its own table so it survives a
//    restart without making every account save large.
import crypto from 'node:crypto';
import { type Store, pickStore } from './store';
import { CARDS, isConstructedLegal } from '../src/game/cards';
import { PRESET_DECKS, copyLimit, countCards } from '../src/game/decks';
import { log } from './common';
import { type MarketRecord, PACK_PRICE, addCards, boughtToday, cannotBuy, dissolveExcess, marketDay, packSetsOf, priceOf, stockOf } from '../src/market/market';
import { type OpenedPack, type PackSet, openPrizePack } from '../src/campaign/campaign';
import { Rng } from '../src/campaign/rng';

export interface Account {
  id: string;
  created: number;
  /** The browser's own records (profile, decks, career), by storage key. */
  data: Record<string, string>;
  /** Cards owned, by card id. Only the server adds to it. */
  collection: Record<string, number>;
  /** An admin (their Google email is listed in ADMIN_EMAILS; checked at every Google sign-in). */
  admin?: boolean;
  /**
   * Dev test mode, set by an admin: the account plays with the entire card pool (for deck building and constructed
   * matches), to test the metagame without collecting through packs. Its real collection is kept as it was underneath.
   */
  devTest?: boolean;
  /** Pure Soul: the market's currency, earned from cards beyond a full playset. */
  pureSoul?: number;
  /** What it has bought from today's market stall. */
  market?: MarketRecord;
}

/** The browser records an account keeps for its player (anything else is refused). */
export const ACCOUNT_KEYS = ['hollowlands.profile.v2', 'hollowlands.decks.v2', 'hollowlands.career.v1'];
const MAX_VALUE = 96 * 1024;
const SESSION_DAYS = 180;

const TABLES = ['accounts', 'sessions', 'google', 'solo'] as const;
type Db = { accounts: Record<string, Account>; sessions: Record<string, { id: string; until: number }>; google: Record<string, string>; solo: Record<string, string> };
let store: Store | null = null; // picked when accounts are first loaded (after .env is read)
let db: Db = { accounts: {}, sessions: {}, google: {}, solo: {} };

/** For tests: start over with a given store. */
export async function resetAccounts(s: Store) { store = s; db = { accounts: {}, sessions: {}, google: {}, solo: {} }; return loadAccounts(); }
export async function loadAccounts() {
  store ??= pickStore();
  const data = (await store.load([...TABLES])) as Partial<Db> | null;
  db = { accounts: { ...data?.accounts }, sessions: { ...data?.sessions }, google: { ...data?.google }, solo: { ...data?.solo } };
  // Sessions that have run out are forgotten.
  const now = Date.now();
  for (const [k, v] of Object.entries(db.sessions)) if (!v || v.until < now) delete db.sessions[k];
  // Copies beyond a full playset (from before the market) dissolve into Pure Soul.
  let dissolved = 0;
  for (const a of Object.values(db.accounts)) { const ps = dissolveExcess(a.collection); if (ps) { a.pureSoul = (a.pureSoul ?? 0) + ps; dissolved++; } }
  if (dissolved) { log(`Pure Soul: dissolved extra copies on ${dissolved} account(s)`); save(); }
  log(`Accounts: ${Object.keys(db.accounts).length} loaded from ${store.name}${googleClientId() ? '' : ' (Google sign-in is off: GOOGLE_CLIENT_ID is not set)'}`);
}

// ───── saving: quick changes are batched; a failed save is retried ─────
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;
let again = false;
export function save() { if (saveTimer) clearTimeout(saveTimer); saveTimer = setTimeout(() => void saveNow(), 1500); }
async function saveNow(): Promise<void> {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (saving) { again = true; return saving; }
  saving = (async () => {
    try { if (store) await store.save(db as unknown as Record<string, Record<string, unknown>>); } catch (e) { console.error('Could not save accounts (will retry):', (e as Error).message); setTimeout(save, 5000); }
    saving = null;
    if (again) { again = false; await saveNow(); }
  })();
  return saving;
}
/** Wait until everything is stored (before the server shuts down). */
export async function flushAccounts() { if (saveTimer) await saveNow(); while (saving) await saving; }

const rid = (n = 24) => crypto.randomBytes(n).toString('hex');
export class UserError extends Error {}

// ───── sessions ─────
export function newSession(a: Account) {
  const t = rid();
  db.sessions[t] = { id: a.id, until: Date.now() + SESSION_DAYS * 86400e3 };
  save();
  return t;
}
export function bySession(token: string | undefined): Account | null {
  const s = token ? db.sessions[token] : undefined;
  if (!s || s.until < Date.now()) return null;
  return db.accounts[s.id] ?? null;
}
export function signOut(token: string | undefined) { if (token && db.sessions[token]) { delete db.sessions[token]; save(); } }
export const SESSION_MAX_AGE = SESSION_DAYS * 86400;

export function newAccount(): Account {
  const a: Account = { id: rid(8), created: Date.now(), data: {}, collection: {} };
  db.accounts[a.id] = a;
  return a;
}

// ───── Google sign-in ─────
export const googleClientId = () => process.env.GOOGLE_CLIENT_ID || '';
let jwks: { keys: (JsonWebKey & { kid?: string })[]; until: number } = { keys: [], until: 0 };
async function googleKeys() {
  if (Date.now() < jwks.until && jwks.keys.length) return jwks.keys;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new UserError('Could not reach Google to check your sign-in. Try again.');
  const body = (await r.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
  const age = /max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '');
  jwks = { keys: body.keys ?? [], until: Date.now() + (age ? +age[1] * 1000 : 3600e3) };
  return jwks.keys;
}
/** For tests: use these keys instead of fetching Google's. */
export function setGoogleKeys(keys: (JsonWebKey & { kid?: string })[]) { jwks = { keys, until: Date.now() + 3600e3 }; }
const b64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
/** Check a Google ID token; returns its claims. (`keys` can be passed in by tests.) */
export async function verifyGoogle(credential: unknown, keys?: (JsonWebKey & { kid?: string })[]) {
  const cid = googleClientId();
  if (!cid) throw new UserError('Google sign-in is not set up on this server yet.');
  const parts = String(credential ?? '').split('.');
  if (parts.length !== 3) throw new UserError('That Google sign-in did not look right.');
  let header: { kid?: string; alg?: string }, claims: { iss?: string; aud?: string; exp?: number; sub?: string; email?: string; email_verified?: boolean };
  try { header = JSON.parse(b64url(parts[0]).toString('utf8')); claims = JSON.parse(b64url(parts[1]).toString('utf8')); } catch { throw new UserError('That Google sign-in did not look right.'); }
  const jwk = (keys ?? (await googleKeys())).find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') throw new UserError('That Google sign-in could not be checked.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64url(parts[2]));
  if (!ok) throw new UserError('That Google sign-in could not be verified.');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss ?? '')) throw new UserError('That sign-in did not come from Google.');
  if (claims.aud !== cid) throw new UserError('That Google sign-in was meant for a different site.');
  if (!claims.exp || claims.exp * 1000 < Date.now()) throw new UserError('That Google sign-in has expired. Please try again.');
  if (!claims.sub) throw new UserError('That Google sign-in did not name an account.');
  return claims as { sub: string; email?: string; email_verified?: boolean };
}
export async function googleLogin(credential: unknown, keys?: (JsonWebKey & { kid?: string })[]) {
  const claims = await verifyGoogle(credential, keys);
  // Google's user id is stored hashed, so the database alone can't be matched to a Google account.
  const key = crypto.createHash('sha256').update(`hollowlands:${claims.sub}`).digest('hex');
  let a = db.accounts[db.google[key]];
  const fresh = !a;
  if (!a) { a = newAccount(); db.google[key] = a.id; log('new account', a.id); }
  // Admins: Google accounts whose email is listed in ADMIN_EMAILS (comma-separated, set on the host, never in the
  // code). Granted or taken away at every sign-in; the email itself is never saved.
  const email = String(claims.email ?? '').trim().toLowerCase();
  const admin = !!email && claims.email_verified !== false && adminEmails().includes(email);
  if (!!a.admin !== admin) { a.admin = admin || undefined; save(); log(admin ? 'admin access for' : 'admin access removed for', a.id); }
  return { account: a, session: newSession(a), fresh };
}

// ───── what an account holds ─────
/** What the browser is told about its own account. */
export const meView = (a: Account) => ({
  id: a.id, data: a.data, collection: playableCollection(a), hasSolo: !!db.solo[a.id], admin: !!a.admin, devTest: !!a.devTest,
  pureSoul: a.pureSoul ?? 0, market: { day: marketDay(), bought: boughtToday(a.market, marketDay()) },
});
const adminEmails = () => String(process.env.ADMIN_EMAILS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Every constructed card, a full playset of each: the collection of an account in dev test mode. */
const FULL_POOL: Record<string, number> = Object.fromEntries(CARDS.filter(isConstructedLegal).map((c) => [c.id, copyLimit(c)]));
/** The cards an account can build and play with: its own, or the whole pool in dev test mode. */
export const playableCollection = (a: Account) => (a.devTest ? { ...a.collection, ...FULL_POOL } : a.collection);

// ───── admin: dev test mode ─────
/** The name a player goes by (their Soul Mage's name), if they've made one. */
export function accountName(a: Account): string {
  try { return String(JSON.parse(a.data['hollowlands.profile.v2'] ?? 'null')?.name ?? ''); } catch { return ''; }
}
/** Accounts whose player name contains this text (any capitals), for an admin to pick from. */
export function findAccounts(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Object.values(db.accounts)
    .map((a) => ({ a, name: accountName(a) }))
    .filter((x) => x.name.toLowerCase().includes(q))
    .sort((x, y) => (x.name.toLowerCase() === q ? 0 : 1) - (y.name.toLowerCase() === q ? 0 : 1) || x.name.localeCompare(y.name))
    .slice(0, 25)
    .map(({ a, name }) => ({ id: a.id, name, created: a.created, devTest: !!a.devTest, admin: !!a.admin, cards: Object.values(a.collection).reduce((n, k) => n + k, 0) }));
}
export function setDevTest(by: Account, id: string, on: boolean) {
  if (!by.admin) throw new UserError('Only admins can do that.');
  const a = db.accounts[id];
  if (!a) throw new UserError('No such account.');
  a.devTest = on || undefined;
  save();
  log(`dev test mode ${on ? 'on' : 'off'} for`, a.id, `(${accountName(a) || 'unnamed'}) by`, by.id);
  return a;
}

/** Store one of the player's own records. */
export function setData(a: Account, key: unknown, value: unknown) {
  if (typeof key !== 'string' || !ACCOUNT_KEYS.includes(key)) throw new UserError('That cannot be saved to an account.');
  if (value === null) { delete a.data[key]; save(); return; }
  if (typeof value !== 'string' || value.length > MAX_VALUE) throw new UserError('That is too large to save.');
  try { JSON.parse(value); } catch { throw new UserError('That could not be read.'); }
  a.data[key] = value;
  save();
}
/** A new account takes the records this browser already has (its profile, decks and career), never cards. */
export function importData(a: Account, data: unknown) {
  if (!data || typeof data !== 'object') return;
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) if (ACCOUNT_KEYS.includes(k) && !(k in a.data)) { try { setData(a, k, v); } catch { /* skip it */ } }
}

/** Prize cards join the account's collection; copies beyond a full playset dissolve into Pure Soul. */
export function grantCards(a: Account, cards: string[]) {
  const r = addCards(a.collection, cards);
  if (r.gained) a.pureSoul = (a.pureSoul ?? 0) + r.gained;
  save();
  return r;
}

// ───── the market ─────
const marketRng = () => new Rng(crypto.randomInt(2 ** 31));
const checkDay = (day: unknown) => { if (day !== marketDay()) throw new UserError('The merchant has packed up for the day. Here is the new stall.'); return day as number; };
/** Buy one card from today's stall. */
export function buyCard(a: Account, day: unknown, slot: unknown) {
  const d = checkDay(day), k = Number(slot);
  const why = cannotBuy({ day: d, slot: k, pureSoul: a.pureSoul ?? 0, collection: a.collection, record: a.market });
  if (why) throw new UserError(why);
  const id = stockOf(d)[k];
  a.pureSoul = (a.pureSoul ?? 0) - priceOf(id);
  a.market = { day: d, bought: [...boughtToday(a.market, d), k] };
  grantCards(a, [id]);
  log('market: bought', id, 'for', a.id);
  return id;
}
/** Buy and open a pack of the merchant's region or of the Acropolis. */
export function buyPack(a: Account, day: unknown, set: unknown): OpenedPack {
  const d = checkDay(day);
  if (!packSetsOf(d).includes(set as PackSet)) throw new UserError('That pack is not for sale today.');
  if ((a.pureSoul ?? 0) < PACK_PRICE) throw new UserError('You do not have enough Pure Soul.');
  a.pureSoul = (a.pureSoul ?? 0) - PACK_PRICE;
  const pack = openPrizePack(set as PackSet, marketRng());
  const r = grantCards(a, pack.cards);
  Object.assign(pack, { fresh: r.fresh, dissolved: r.dissolved, pureSoul: r.gained });
  log('market: pack', set, 'for', a.id);
  return pack;
}
/** Can this account play this deck? A preset deck, or one made only of cards it owns. */
export function canPlayDeck(a: Account | null | undefined, cards: string[]) {
  const want = countCards(cards);
  const isPreset = PRESET_DECKS.some((d) => { const c = countCards(d.cards); return Object.keys(c).length === Object.keys(want).length && Object.entries(c).every(([id, n]) => want[id] === n); });
  if (isPreset) return true;
  if (!a) return false;
  if (a.devTest) return true; // dev test mode: the whole card pool
  return Object.entries(want).every(([id, n]) => (a.collection[id] ?? 0) >= n);
}

/** The account's solo game in progress (the campaign state as JSON), saved or cleared. */
export function saveSolo(a: Account, state: string | null) {
  if (state === null) delete db.solo[a.id]; else db.solo[a.id] = state;
  save();
}
export const loadSolo = (a: Account): string | null => db.solo[a.id] ?? null;
export function accountById(id: string) { return db.accounts[id] ?? null; }
