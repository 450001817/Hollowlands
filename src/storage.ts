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

// Account saves are batched per record, so dragging cards in and out of a deck sends one save, not twenty. A save that
// doesn't arrive (offline, or the server waking up) is tried again until it does; one the server refuses is reported.
const pending = new Map<string, string | null>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = 0;
/** Why the account isn't up to date, if it isn't: 'retrying' (can't reach the server), 'signed-out' (the session ended), 'refused'. */
export type SaveTrouble = 'retrying' | 'signed-out' | 'refused' | null;
let trouble: SaveTrouble = null;
export const saveTrouble = () => trouble;
const setTrouble = (t: SaveTrouble) => { if (t !== trouble) { trouble = t; listeners.forEach((f) => f()); } };
/** Changes not yet confirmed by the server (so a fresh copy from the server mustn't replace them). */
export const savesPending = () => pending.size > 0 || inFlight > 0;
function schedule(ms: number) { if (timer) clearTimeout(timer); timer = setTimeout(sendSaves, ms); }
function sendSaves(leaving = false) {
  timer = null;
  for (const [key, value] of pending) {
    const body = JSON.stringify({ key, value });
    inFlight++;
    // keepalive lets a save made just before the tab closes still arrive (browsers cap such a body at 64 KB).
    void fetch('api/data', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: leaving && body.length < 60000 })
      .then((r) => {
        if (r.ok) { if (!pending.size) setTrouble(null); return; }
        if (r.status === 401) setTrouble('signed-out');
        else if (r.status >= 500) throw new Error('server');
        else setTrouble('refused');
      })
      .catch(() => {
        // Not sent: keep it (unless a newer change to the same record is already waiting) and try again shortly.
        if (!pending.has(key)) pending.set(key, value);
        setTrouble('retrying');
        schedule(5000);
      })
      .finally(() => { inFlight--; });
  }
  pending.clear();
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { if (pending.size) { if (timer) clearTimeout(timer); sendSaves(true); } });

export function writeItem(key: string, value: string | null) {
  if (me && ACCOUNT_KEYS.includes(key)) {
    if (value === null) delete me.data[key]; else me.data[key] = value;
    pending.set(key, value);
    schedule(600);
    return;
  }
  if (!hasStorage()) return;
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
