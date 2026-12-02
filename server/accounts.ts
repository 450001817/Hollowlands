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
import { CARDS } from '../src/game/cards';
import { PRESET_DECKS, countCards } from '../src/game/decks';
import { log } from './common';

export interface Account {
  id: string;
  created: number;
  /** The browser's own records (profile, decks, career), by storage key. */
  data: Record<string, string>;
  /** Cards owned, by card id. Only the server adds to it. */
  collection: Record<string, number>;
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
  let header: { kid?: string; alg?: string }, claims: { iss?: string; aud?: string; exp?: number; sub?: string };
  try { header = JSON.parse(b64url(parts[0]).toString('utf8')); claims = JSON.parse(b64url(parts[1]).toString('utf8')); } catch { throw new UserError('That Google sign-in did not look right.'); }
  const jwk = (keys ?? (await googleKeys())).find((k) => k.kid === header.kid);
  if (!jwk || header.alg !== 'RS256') throw new UserError('That Google sign-in could not be checked.');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64url(parts[2]));
  if (!ok) throw new UserError('That Google sign-in could not be verified.');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss ?? '')) throw new UserError('That sign-in did not come from Google.');
  if (claims.aud !== cid) throw new UserError('That Google sign-in was meant for a different site.');
  if (!claims.exp || claims.exp * 1000 < Date.now()) throw new UserError('That Google sign-in has expired. Please try again.');
  if (!claims.sub) throw new UserError('That Google sign-in did not name an account.');
  return claims as { sub: string };
}
export async function googleLogin(credential: unknown, keys?: (JsonWebKey & { kid?: string })[]) {
  const claims = await verifyGoogle(credential, keys);
  // Google's user id is stored hashed, so the database alone can't be matched to a Google account.
  const key = crypto.createHash('sha256').update(`hollowlands:${claims.sub}`).digest('hex');
  let a = db.accounts[db.google[key]];
  const fresh = !a;
  if (!a) { a = newAccount(); db.google[key] = a.id; log('new account', a.id); }
  return { account: a, session: newSession(a), fresh };
}

// ───── what an account holds ─────
/** What the browser is told about its own account. */
export const meView = (a: Account) => ({ id: a.id, data: a.data, collection: a.collection, hasSolo: !!db.solo[a.id] });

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

const KNOWN = new Set(CARDS.map((c) => c.id));
/** Prize cards join the account's collection. */
export function grantCards(a: Account, cards: string[]) {
  for (const id of cards) if (KNOWN.has(id)) a.collection[id] = (a.collection[id] ?? 0) + 1;
  save();
}
/** Can this account play this deck? A preset deck, or one made only of cards it owns. */
export function canPlayDeck(a: Account | null | undefined, cards: string[]) {
  const want = countCards(cards);
  const isPreset = PRESET_DECKS.some((d) => { const c = countCards(d.cards); return Object.keys(c).length === Object.keys(want).length && Object.entries(c).every(([id, n]) => want[id] === n); });
  if (isPreset) return true;
  if (!a) return false;
  return Object.entries(want).every(([id, n]) => (a.collection[id] ?? 0) >= n);
}

/** The account's solo game in progress (the campaign state as JSON), saved or cleared. */
export function saveSolo(a: Account, state: string | null) {
  if (state === null) delete db.solo[a.id]; else db.solo[a.id] = state;
  save();
}
export const loadSolo = (a: Account): string | null => db.solo[a.id] ?? null;
export function accountById(id: string) { return db.accounts[id] ?? null; }
