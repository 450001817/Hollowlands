// One match on the server: the real engine, each seat either a connected player or a bot.
// Players receive only their own view (src/net/view.ts); every action and answer is checked before the engine sees it.
import crypto from 'node:crypto';
import { Game } from '../src/game/engine';
import { BotAgent, runBotTurn } from '../src/game/bot';
import type { Agent, Choice, PlayerId, Region } from '../src/game/types';
import type { Look } from '../src/campaign/profile';
import { actionFrom, answerFrom, choiceFor, fxFor, viewFor, type Action } from '../src/net/view';
import type { ServerMsg } from '../src/net/protocol';
import { type Client, log, send } from './common';

/** How long a dropped player has to come back. */
export const RECONNECT_SECONDS = 60;
/** The engine's pace between visible steps (ms), so both players can follow the action. */
const PACE = 280;

export const matches = new Map<string, NetMatch>();

export interface MatchOpts {
  /** A connected player, or 'bot'. */
  seats: [Client | 'bot', Client | 'bot'];
  decks: [string[], string[]];
  names: [string, string];
  looks: [Look, Look];
  /** Where the battle is fought: a region (a wild husk, a challenge in the wilds); the Acropolis by default. */
  arena?: Region;
  /** Per seat: the battle's title, the region it's fought in, and the opponent's sprite (a wild husk). */
  extras?: [MatchExtras, MatchExtras];
  /** When a dropped player doesn't come back: 'concede' (duels) or 'bot' (a full game: a bot plays on for them). */
  onAbandon?: 'concede' | 'bot';
  /** The result, from the server's seats (0 = seats[0]). */
  onEnd?: (winner: PlayerId | 'draw' | null) => void;
  /** Each decision a player owes has this long (ms); when it runs out a bot makes it for them. */
  actionMs?: number;
  /** A player's clock ran out. Returns true if they've now struck out (a bot takes over, or they concede). */
  onTimeout?: (p: PlayerId) => boolean;
}
type MatchExtras = { title?: string; theme?: string; oppSprite?: string; souls?: boolean };
/** Timeouts before a player in a plain duel concedes. */
const DUEL_STRIKES = 3;

export class NetMatch {
  id = crypto.randomUUID();
  keys: [string, string] = [crypto.randomBytes(16).toString('hex'), crypto.randomBytes(16).toString('hex')];
  g: Game;
  seats: [Client | null, Client | null];
  bots: [boolean, boolean];
  pending: [{ choice: Choice; resolve: (v: unknown) => void } | null, { choice: Choice; resolve: (v: unknown) => void } | null] = [null, null];
  lastFx: [number, number] = [0, 0];
  drawOffer: PlayerId | null = null;
  away: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null] = [null, null];
  awayUntil: [number, number] = [0, 0];
  over = false;
  private flushQueued = false;
  private botTurn = false;
  /** The 1-minute clock: who the match is waiting on, since when, and each side's strikes and actions. */
  private clock: { p: PlayerId; key: string; until: number } | null = null;
  private strikes: [number, number] = [0, 0];
  private acted: [number, number] = [0, 0];
  private ticker: ReturnType<typeof setInterval> | null = null;
  /** Other players watching (full games): they get the public view, from seat 0's side. */
  watchers = new Set<Client>();
  private lastFxWatch = 0;

  constructor(public o: MatchOpts) {
    this.seats = o.seats.map((x) => (x === 'bot' ? null : x)) as [Client | null, Client | null];
    this.bots = o.seats.map((x) => x === 'bot') as [boolean, boolean];
    const agent = (p: PlayerId): Agent => ({
      choose: (g, _p, c) => (this.bots[p] ? new BotAgent().choose(g, p, c) : new Promise((resolve) => { this.pending[p] = { choice: c, resolve }; this.flush(); })),
    });
    const first: PlayerId = crypto.randomInt(2) as PlayerId;
    this.g = Game.create({ decks: o.decks, names: o.names, seed: crypto.randomInt(2 ** 31), first, arena: o.arena }, [agent(0), agent(1)], PACE);
    this.g.paceFor = [this.bots[0] ? 1.6 : 1, this.bots[1] ? 1.6 : 1];
    this.g.subscribe(() => this.flush());
    matches.set(this.id, this);
    for (const p of [0, 1] as PlayerId[]) this.announce(p);
    log('match', this.id.slice(0, 8), o.names.join(' vs '));
    if (o.actionMs) this.ticker = setInterval(() => this.tickClock(), 1000);
    void this.g.startAction().then(() => this.flush());
  }

  /** Who the match is waiting on: a player with a choice to make, or the player whose turn it is. */
  private waitingOn(): PlayerId | null {
    const g = this.g;
    if (g.s.winner !== null || this.over) return null;
    for (const p of [0, 1] as PlayerId[]) if (this.pending[p] && !this.bots[p]) return p;
    if (!g.busy && !this.bots[g.s.active] && !this.pending[0] && !this.pending[1]) return g.s.active;
    return null;
  }
  private updateClock() {
    if (!this.o.actionMs) return;
    const p = this.waitingOn();
    if (p === null) { this.clock = null; return; }
    const key = `${p}:${this.g.s.turn}:${this.acted[p]}:${this.pending[p] ? 'choice' : 'turn'}`;
    if (this.clock?.key !== key) this.clock = { p, key, until: Date.now() + this.o.actionMs };
  }
  private tickClock() {
    const k = this.clock;
    if (!k || this.over || Date.now() < k.until) return;
    const p = k.p;
    this.clock = null;
    this.acted[p]++;
    const out = this.o.onTimeout ? this.o.onTimeout(p) : ++this.strikes[p] >= DUEL_STRIKES;
    log('timeout', this.o.names[p], out ? '(struck out)' : '');
    if (out) {
      if (this.o.onAbandon === 'bot' || this.o.onTimeout) this.botTakeover(p);
      else { this.g.concede(p); this.flush(); }
      return;
    }
    // A bot makes this one decision: the choice waiting, or the rest of this turn.
    const pr = this.pending[p];
    if (pr) { this.pending[p] = null; void new BotAgent().choose(this.g, p, pr.choice).then((v) => { pr.resolve(v); this.flush(); }); return; }
    if (this.g.s.active === p && !this.g.busy) {
      this.botTurn = true;
      runBotTurn(this.g, p, 600).catch((e) => log('timeout turn failed', e)).finally(() => { this.botTurn = false; this.flush(); });
    }
  }

  private announce(p: PlayerId) {
    const c = this.seats[p];
    if (!c) return;
    c.watching?.unwatch(c); // your own match takes over the screen
    c.match = this; c.seat = p;
    const o = (1 - p) as PlayerId;
    send(c, {
      t: 'match', matchId: this.id, seatKey: this.keys[p],
      you: { name: this.o.names[p], look: this.o.looks[p] }, opp: { name: this.o.names[o], look: this.o.looks[o] }, ...this.o.extras?.[p],
    });
  }

  /** Send each connected player their view (many engine updates in one tick become one message), and play the bots. */
  flush() {
    if (this.flushQueued) return;
    this.flushQueued = true;
    setImmediate(() => {
      this.flushQueued = false;
      const g = this.g;
      this.updateClock();
      for (const p of [0, 1] as PlayerId[]) {
        const fresh = g.fx.filter((f) => f.id > this.lastFx[p]);
        if (fresh.length) this.lastFx[p] = fresh[fresh.length - 1].id;
        const c = this.seats[p];
        if (!c) continue;
        const pr = this.pending[p];
        const o = (1 - p) as PlayerId;
        send(c, {
          t: 'state', s: viewFor(g.s, p), fx: fresh.map((f) => fxFor(f, p)),
          prompt: pr ? choiceFor(pr.choice, p) : null, busy: g.busy,
          draw: this.drawOffer === null ? 'none' : this.drawOffer === p ? 'sent' : 'received',
          oppAway: this.away[o] ? Math.max(0, Math.ceil((this.awayUntil[o] - Date.now()) / 1000)) : undefined,
          timeLeft: this.clock?.p === p ? Math.max(0, Math.ceil((this.clock.until - Date.now()) / 1000)) : undefined,
        });
      }
      const fresh = g.fx.filter((f) => f.id > this.lastFxWatch);
      if (fresh.length) this.lastFxWatch = fresh[fresh.length - 1].id;
      if (this.watchers.size) {
        const msg: ServerMsg = { t: 'watchState', s: viewFor(g.s, 0, true), fx: fresh, busy: g.busy };
        for (const w of this.watchers) send(w, msg);
      }
      if (g.s.winner !== null && !this.over) { this.finish(g.s.winner === 'draw' ? 'draw' : 'win'); return; }
      this.driveBot();
    });
  }

  /** A bot seat takes its turn whenever it's its move and nothing else is happening. */
  private driveBot() {
    const g = this.g, p = g.s.active;
    if (this.over || !this.bots[p] || g.busy || g.s.winner !== null || this.botTurn) return;
    this.botTurn = true;
    setTimeout(() => {
      runBotTurn(g, p, 900).catch((e) => log('bot turn failed', e)).finally(() => { this.botTurn = false; this.flush(); });
    }, 500);
  }

  finish(reason: string) {
    this.over = true;
    if (this.ticker) clearInterval(this.ticker);
    const w = this.g.s.winner;
    for (const p of [0, 1] as PlayerId[]) {
      const c = this.seats[p];
      // Each player hears the result from their own side (they are player 0 in their view).
      send(c, { t: 'ended', winner: w === null || w === 'draw' ? w : (w === p ? 0 : 1), reason });
      if (c && c.match === this) { c.match = undefined; c.seat = undefined; }
      if (this.away[p]) clearTimeout(this.away[p]!);
    }
    this.pending = [null, null]; // an abandoned choice is never answered with something the engine didn't offer
    this.endWatching(w);
    setTimeout(() => matches.delete(this.id), 5 * 60_000);
    log('match over', this.id.slice(0, 8), reason, w);
    try { this.o.onEnd?.(w); } catch (e) { log('onEnd failed', e); }
  }

  /** Stop this match without a result (its game is being put away or given up). */
  finishQuietly() {
    if (this.over) return;
    this.over = true;
    if (this.ticker) clearInterval(this.ticker);
    for (const p of [0, 1] as PlayerId[]) {
      const c = this.seats[p];
      if (c && c.match === this) { send(c, { t: 'ended', winner: null, reason: 'closed' }); c.match = undefined; c.seat = undefined; }
      if (this.away[p]) clearTimeout(this.away[p]!);
    }
    this.pending = [null, null];
    this.endWatching(null);
    matches.delete(this.id);
  }

  // ───── spectators ─────
  /** Start watching this match: its title and looks, then the current state at once. */
  watch(c: Client) {
    if (this.over || c.match || this.seats.includes(c)) return false;
    c.watching?.unwatch(c);
    this.watchers.add(c); c.watching = this;
    const ex = this.o.extras?.[0];
    send(c, { t: 'watchStart', matchId: this.id, title: ex?.title, theme: ex?.theme, oppSprite: ex?.oppSprite, souls: ex?.souls, looks: this.o.looks });
    send(c, { t: 'watchState', s: viewFor(this.g.s, 0, true), fx: [], busy: this.g.busy });
    return true;
  }
  unwatch(c: Client) {
    this.watchers.delete(c);
    if (c.watching === this) c.watching = undefined;
  }
  private endWatching(winner: PlayerId | 'draw' | null) {
    for (const w of this.watchers) { send(w, { t: 'watchEnded', winner }); if (w.watching === this) w.watching = undefined; }
    this.watchers.clear();
  }

  act(p: PlayerId, raw: Action) {
    const g = this.g;
    if (this.over || this.bots[p]) return;
    let a = raw;
    // Lines are turned for seat 1 only when the spell really targets a line (decided here, never by the browser).
    if (raw.kind === 'cast') {
      const iid = raw.iid;
      const inst = g.hand(p).find((i) => i.iid === iid) ?? g.pl(p).spells.find((i) => i.iid === iid) ?? g.pl(p).purgatory.find((i) => i.iid === iid);
      a = { kind: 'cast', iid, target: typeof raw.target === 'number' ? raw.target : undefined, line: !!inst && g.def(inst).target?.kind === 'line' };
    }
    a = actionFrom(a, p);
    this.acted[p]++;
    switch (a.kind) {
      case 'summon': void g.summonAction(p, a.iid, a.pos, !!a.faceDown); break;
      case 'move': void g.moveAction(p, a.uid, a.dest); break;
      case 'command': void g.commandAction(p, a.uid); break;
      case 'cast': void g.castAction(p, a.iid, a.target); break;
      case 'advance': void g.advancePhase(p); break;
      case 'endTurn': void g.endTurnAction(p); break;
      case 'concede': g.concede(p); this.flush(); break;
      case 'offerDraw':
        // A bot answers at once, as it does offline.
        if (this.bots[1 - p]) { if (g.botAcceptsDraw((1 - p) as PlayerId).accept) g.agreeDraw(); this.flush(); break; }
        this.drawOffer = p; this.flush(); break;
      case 'answerDraw':
        if (this.drawOffer === (1 - p)) { if (a.accept) g.agreeDraw(); this.drawOffer = null; this.flush(); }
        break;
    }
  }

  answer(p: PlayerId, v: unknown) {
    const pr = this.pending[p];
    if (!pr) return;
    const val = answerFrom(pr.choice, v, p);
    if (!validAnswer(pr.choice, val)) { log('rejected answer from', this.o.names[p], JSON.stringify(v)); this.flush(); return; }
    this.pending[p] = null;
    this.acted[p]++;
    pr.resolve(val);
    this.flush();
  }

  drop(p: PlayerId) {
    if (this.over) return;
    this.seats[p] = null;
    this.awayUntil[p] = Date.now() + RECONNECT_SECONDS * 1000;
    this.away[p] = setTimeout(() => {
      this.away[p] = null;
      if (this.seats[p] || this.over) return;
      if (this.o.onAbandon === 'bot') this.botTakeover(p);
      else { this.g.concede(p); this.flush(); }
    }, RECONNECT_SECONDS * 1000);
    this.flush();
  }
  /** A bot plays on for a player who left (full games: the others aren't kept waiting). */
  botTakeover(p: PlayerId) {
    if (this.over || this.bots[p]) return;
    this.bots[p] = true;
    this.seats[p] = null;
    const pr = this.pending[p];
    if (pr) { this.pending[p] = null; void new BotAgent().choose(this.g, p, pr.choice).then(pr.resolve); }
    this.flush();
  }
  rejoin(p: PlayerId, c: Client) {
    if (this.away[p]) { clearTimeout(this.away[p]!); this.away[p] = null; }
    if (this.bots[p]) return false; // a bot already took over
    this.seats[p] = c;
    this.announce(p);
    this.lastFx[p] = this.g.fx.length ? this.g.fx[this.g.fx.length - 1].id : 0; // don't replay old animations
    this.flush();
    return true;
  }
}

/** An answer is only accepted if it is one of the options the engine offered (in the right shape). */
export function validAnswer(c: Choice, v: unknown): boolean {
  const ids = (xs: unknown): xs is number[] => Array.isArray(xs) && xs.every((x) => typeof x === 'number');
  const distinct = (xs: number[]) => new Set(xs).size === xs.length;
  switch (c.kind) {
    case 'yesno': return typeof v === 'boolean';
    case 'unit': return (v === null && !!c.optional) || (typeof v === 'number' && c.options.includes(v));
    case 'battleSpell': return v === null || (typeof v === 'number' && c.options.includes(v));
    case 'option': return (v === null && !!c.optional) || (typeof v === 'string' && c.options.includes(v));
    case 'space': return (v === null && !!c.optional) || (!!v && typeof v === 'object' && c.options.some((o) => o.r === (v as { r: number }).r && o.c === (v as { c: number }).c));
    case 'units': return ids(v) && distinct(v) && v.every((x) => c.options.includes(x)) && v.length >= c.min && v.length <= c.max;
    case 'cards': return ids(v) && distinct(v) && v.every((x) => c.options.some((o) => o.iid === x)) && v.length >= c.min && v.length <= c.max;
  }
}
