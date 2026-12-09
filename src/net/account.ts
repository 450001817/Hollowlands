// Signing in: Google's sign-in button, the session with the game server, and keeping the browser's copy of the account.
// The server holds the session in an HttpOnly cookie, so this page never sees it.
import { useEffect, useState } from 'react';
import { currentAccount, onAccountChange, savesPending, setAccount } from '../storage';
import type { AccountView } from './protocol';

/** The Google client id, if sign-in is set up on this server. */
let googleId: string | null = null;
let ready = false;
export const googleClientId = () => googleId;

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { credentials: 'same-origin', ...init });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `The server said ${r.status}.`);
  return body as T;
}

/**
 * Before the game draws: find out whether this browser is signed in. (If the server can't be reached, the game runs
 * from this browser's own records, as it always could.)
 */
export async function initAccount(): Promise<void> {
  const timeout = new Promise<void>((done) => setTimeout(done, 4000));
  const load = (async () => {
    try {
      const [cfg, me] = await Promise.all([getJson<{ google: string | null }>('api/config'), getJson<{ me: AccountView | null }>('api/me')]);
      googleId = cfg.google;
      setAccount(me.me);
      // Anything made in this browser while signed out joins the account (whether it is new or not).
      if (me.me) await mergeLocal().catch(() => {});
      if (new URLSearchParams(location.search).has('signin')) history.replaceState(null, '', location.pathname);
    } catch { /* no server (offline or a plain static build): this browser only */ }
    ready = true;
  })();
  await Promise.race([load, timeout]);
}

const PROFILE = 'hollowlands.profile.v2', DECKS = 'hollowlands.decks.v2', CAREER = 'hollowlands.career.v1';
/** Per account: this browser's deck list as it was when last brought over, so a deck deleted on the account stays deleted. */
const MERGED = 'hollowlands.merged.v1';
type SavedDeck = { id: string; name: string; cards: string[] };
const sameDeck = (a: SavedDeck, b: SavedDeck) => a.id === b.id || (a.name === b.name && [...a.cards].sort().join() === [...b.cards].sort().join());
const parse = <T,>(s: string | null | undefined, or: T): T => { try { return s ? JSON.parse(s) : or; } catch { return or; } };

/**
 * Bring this browser's records into the signed-in account (never its cards: those must be earned on the server).
 * Its Soul Mage and career fill in only what the account lacks; its custom decks are added to the account's, once.
 */
export async function mergeLocal() {
  const me = currentAccount();
  if (!me || typeof localStorage === 'undefined') return;
  const put = async (key: string, value: string) => {
    const r = await getJson<{ me: AccountView }>('api/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) });
    me.data[key] = r.me.data[key] ?? value;
  };
  for (const key of [PROFILE, CAREER]) {
    const local = localStorage.getItem(key);
    if (local && !me.data[key]) await put(key, local);
  }
  const localDecks = localStorage.getItem(DECKS);
  const merged = parse<Record<string, string>>(localStorage.getItem(MERGED), {});
  if (localDecks && merged[me.id] !== localDecks) {
    const mine = parse<SavedDeck[]>(me.data[DECKS], []);
    const add = parse<SavedDeck[]>(localDecks, []).filter((d) => d && Array.isArray(d.cards) && !mine.some((m) => sameDeck(m, d)));
    if (add.length) await put(DECKS, JSON.stringify([...mine, ...add]));
    merged[me.id] = localDecks;
    localStorage.setItem(MERGED, JSON.stringify(merged));
  }
}

/**
 * Coming back to the game (another tab, or another device in the meantime): read the account again, so this page
 * shows, and then saves on top of, the latest decks and Soul Mage rather than its own older copy.
 */
let refreshing = false;
async function refreshAccount() {
  if (!currentAccount() || refreshing || savesPending()) return;
  refreshing = true;
  try {
    const r = await getJson<{ me: AccountView | null }>('api/me');
    const now = currentAccount();
    if (!r.me || !now || r.me.id !== now.id || savesPending()) return; // signed out elsewhere: leave this page be until it reloads
    const changed = JSON.stringify(r.me.data) !== JSON.stringify(now.data) || JSON.stringify(r.me.collection) !== JSON.stringify(now.collection);
    if (changed) setAccount(r.me);
  } catch { /* offline: keep what we have */ } finally { refreshing = false; }
}
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => void refreshAccount());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void refreshAccount(); });
}

/** Google's popup handed us a sign-in: start a session with it, then reload so everything reads from the account. */
export async function signInWithGoogle(credential: string) {
  const r = await getJson<{ me: AccountView; fresh: boolean }>('api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
  setAccount(r.me);
  await mergeLocal().catch(() => {});
  location.reload();
}
export async function signOut() {
  await getJson('api/signout', { method: 'POST' }).catch(() => {});
  location.reload();
}

/** The signed-in account (null when signed out), kept up to date. */
export function useAccount(): AccountView | null {
  const [, setV] = useState(0);
  useEffect(() => onAccountChange(() => setV((v) => v + 1)), []);
  return currentAccount();
}
export const accountReady = () => ready;

// ───── Google's sign-in button ─────
type Gsi = { accounts: { id: { initialize(o: object): void; renderButton(el: HTMLElement, o: object): void } } };
let gsiLoad: Promise<Gsi> | null = null;
function loadGsi(): Promise<Gsi> {
  gsiLoad ??= new Promise((done, fail) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => done((window as unknown as { google: Gsi }).google);
    s.onerror = () => { gsiLoad = null; fail(new Error('Could not reach Google.')); };
    document.head.appendChild(s);
  });
  return gsiLoad;
}
/** Google's popup can stick on a blank page in Safari and on iPhones and iPads, so they sign in by redirect. */
const useRedirect = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent));
/** Apps' built-in browsers (Instagram, Facebook, TikTok…), where Google refuses to sign anyone in. */
export const inAppBrowser = () => /FBAN|FBAV|Instagram|Line\/|TikTok|Snapchat|Twitter|; wv\)/i.test(navigator.userAgent);

export async function renderGoogleButton(el: HTMLElement, onError: (msg: string) => void) {
  if (!googleId) return;
  const g = await loadGsi();
  const redirect = useRedirect();
  g.accounts.id.initialize({
    client_id: googleId,
    ux_mode: redirect ? 'redirect' : 'popup',
    login_uri: `${location.origin}/auth/google`,
    callback: (r: { credential: string }) => { signInWithGoogle(r.credential).catch((e: Error) => onError(e.message)); },
  });
  g.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with' });
}
