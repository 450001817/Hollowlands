// Where the player's things are kept: this browser, or (signed in) their account on the server.
//
// Signed in, the account is the one record: the profile, decks and career are read from it and every change is sent to
// the server, and the collection is whatever the server says the account owns (only the server adds cards to it).
// Signed out, everything stays in this browser, as before.
import type { AccountView } from './net/protocol';

/** The records an account keeps (the same list the server accepts). */
export const ACCOUNT_KEYS = ['hollowlands.profile.v2', 'hollowlands.decks.v2', 'hollowlands.career.v1'];

let me: AccountView | null = null;
const listeners = new Set<() => void>();
export const currentAccount = () => me;
export const signedIn = () => !!me;
export function setAccount(m: AccountView | null) { me = m; listeners.forEach((f) => f()); }
export function onAccountChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

const hasStorage = () => typeof localStorage !== 'undefined';

export function readItem(key: string): string | null {
  if (me && ACCOUNT_KEYS.includes(key)) return me.data[key] ?? null;
  return hasStorage() ? localStorage.getItem(key) : null;
}

// Account saves are batched per record, so dragging cards in and out of a deck sends one save, not twenty.
const pending = new Map<string, string | null>();
let timer: ReturnType<typeof setTimeout> | null = null;
function sendSaves() {
  timer = null;
  for (const [key, value] of pending) {
    void fetch('api/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) })
      .catch(() => { /* offline: the next change sends it again */ });
  }
  pending.clear();
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (timer) { clearTimeout(timer); sendSaves(); } });

export function writeItem(key: string, value: string | null) {
  if (me && ACCOUNT_KEYS.includes(key)) {
    if (value === null) delete me.data[key]; else me.data[key] = value;
    pending.set(key, value);
    if (timer) clearTimeout(timer);
    timer = setTimeout(sendSaves, 600);
    return;
  }
  if (!hasStorage()) return;
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
