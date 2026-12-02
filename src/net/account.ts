// Signing in: Google's sign-in button, the session with the game server, and keeping the browser's copy of the account.
// The server holds the session in an HttpOnly cookie, so this page never sees it.
import { useEffect, useState } from 'react';
import { ACCOUNT_KEYS, currentAccount, onAccountChange, setAccount } from '../storage';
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
      // Coming back from Google's redirect sign-in with a brand new account: bring this browser's records along.
      const q = new URLSearchParams(location.search);
      if (q.get('signin') === 'new' && me.me) await importLocal();
      if (q.has('signin')) history.replaceState(null, '', location.pathname);
    } catch { /* no server (offline or a plain static build): this browser only */ }
    ready = true;
  })();
  await Promise.race([load, timeout]);
}

/** A new account takes this browser's profile, decks and career (never its cards: those must be earned on the server). */
async function importLocal() {
  const data: Record<string, string> = {};
  for (const k of ACCOUNT_KEYS) { const v = localStorage.getItem(k); if (v) data[k] = v; }
  if (!Object.keys(data).length) return;
  const r = await getJson<{ me: AccountView }>('api/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) });
  setAccount(r.me);
}

/** Google's popup handed us a sign-in: start a session with it, then reload so everything reads from the account. */
export async function signInWithGoogle(credential: string) {
  const r = await getJson<{ me: AccountView; fresh: boolean }>('api/auth/google', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }) });
  setAccount(r.me);
  if (r.fresh) await importLocal().catch(() => {});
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
