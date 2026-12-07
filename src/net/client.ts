// The browser side of online play: one WebSocket to the game server, the lobby state, and OnlineGame, a mirror of the
// match the server is running. The battle screen draws OnlineGame exactly like a local game (its lookups work on the
// mirrored state); its actions are sent to the server instead of being played here.
import { useEffect, useState } from 'react';
import { Game } from '../game/engine';
import type { Agent, GameState, PlayerId, Pos } from '../game/types';
import { DEFAULT_LOOK, type Look, loadProfile } from '../campaign/profile';
import type { ClientMsg, LobbyView, MatchView, ServerMsg } from './protocol';
import { OnlineCampaign } from './online-campaign';
import { currentAccount, setAccount } from '../storage';
import type { Action } from './view';

const NO_AGENT: Agent = { choose: () => new Promise(() => {}) };

/** A mirror of the server's match, from this player's side (always player 0). */
export class OnlineGame extends Game {
  readonly online = true;
  drawOffer: MatchView['draw'] = 'none';
  oppAway?: number;
  /** Watching someone else's match: nothing can be done in it. */
  readonly spectating: boolean;
  constructor(private conn: Connection, s: GameState, spectating = false) { super(s, [NO_AGENT, NO_AGENT], false, 0); this.spectating = spectating; }

  /** A new view from the server: the state, new visual events and any choice waiting on this player. */
  apply(v: MatchView) {
    this.s = v.s;
    for (const f of v.fx) this.fx.push(f);
    if (this.fx.length > 60) this.fx.splice(0, this.fx.length - 60);
    this.prompt = v.prompt && !this.spectating ? { p: 0, choice: v.prompt, resolve: (x: unknown) => this.conn.send({ t: 'answer', v: x }) } : null;
    this.busy = v.busy;
    this.drawOffer = v.draw;
    this.oppAway = v.oppAway;
    this.emit();
  }
  private act(a: Action) { if (!this.spectating) this.conn.send({ t: 'action', action: a }); return Promise.resolve(); }
  override answer(v: unknown) { const pr = this.prompt; if (pr) { this.prompt = null; pr.resolve(v); this.emit(); } }
  override summonAction(_p: PlayerId, iid: number, pos: Pos, faceDown: boolean) { return this.act({ kind: 'summon', iid, pos, faceDown }); }
  override moveAction(_p: PlayerId, uid: number, dest: Pos) { return this.act({ kind: 'move', uid, dest }); }
  override commandAction(_p: PlayerId, uid: number) { return this.act({ kind: 'command', uid }); }
  override castAction(_p: PlayerId, iid: number, target?: unknown) { return this.act({ kind: 'cast', iid, target: typeof target === 'number' ? target : undefined }); }
  override advancePhase(_p: PlayerId) { return this.act({ kind: 'advance' }); }
  override endTurnAction(_p: PlayerId) { return this.act({ kind: 'endTurn' }); }
  override startAction() { return Promise.resolve(); }
  override concede(_p: PlayerId) { void this.act({ kind: 'concede' }); }
  offerDraw() { void this.act({ kind: 'offerDraw' }); }
  answerDraw(accept: boolean) { void this.act({ kind: 'answerDraw', accept }); }
}

export type OnlineStatus = 'offline' | 'connecting' | 'online';
export interface OnlineState {
  status: OnlineStatus;
  /** In the lobby: waiting in matchmaking, or hosting a room with this code. */
  queued: boolean;
  room: string | null;
  error: string | null;
  game: OnlineGame | null;
  you: { name: string; look: Look } | null;
  opp: { name: string; look: Look } | null;
  ended: { winner: PlayerId | 'draw' | null; reason: string } | null;
  /** A full game being gathered, and the game itself once it starts. */
  lobby: LobbyView | null;
  campaign: OnlineCampaign | null;
  /** The current battle's title, region and the wild husk's sprite (in a full game). */
  matchInfo: { title?: string; theme?: string; oppSprite?: string; souls?: boolean } | null;
  /** Another player's match being watched (full games), and its result once it's over. */
  watching: { game: OnlineGame | null; matchId: string; title?: string; theme?: string; oppSprite?: string; souls?: boolean; looks: [Look, Look]; ended: boolean } | null;
}
const GAME_KEY = 'hollowlands.online.game';
/** Battle steps with animations are shown at least this far apart (ms)… */
const STEADY_MS = 200;
/** …or this far apart while catching up on several. */
const CATCH_UP_MS = 70;
const REJOIN_KEY = 'hollowlands.online.rejoin';

/** The one connection to the game server (reconnects, and rejoins a running match after a dropped connection). */
export class Connection {
  private ws: WebSocket | null = null;
  private listeners = new Set<() => void>();
  private hello: { name: string; look: Look } | null = null;
  private retry = 0;
  state: OnlineState = { status: 'offline', queued: false, room: null, error: null, game: null, you: null, opp: null, ended: null, lobby: null, campaign: null, matchInfo: null, watching: null };

  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  private set(p: Partial<OnlineState>) { this.state = { ...this.state, ...p }; this.listeners.forEach((f) => f()); }

  connect(name: string, look: Look) {
    this.hello = { name, look };
    if (this.ws && this.ws.readyState <= 1) { this.send({ t: 'hello', name, look }); return; }
    this.set({ status: 'connecting', error: null });
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${location.pathname.replace(/[^/]*$/, '')}ws`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      ws.send(JSON.stringify({ t: 'hello', ...this.hello }));
      // Back into a match we dropped out of (the server holds our seat for a minute).
      const rj = sessionStorage.getItem(REJOIN_KEY);
      if (rj) ws.send(JSON.stringify({ t: 'rejoin', ...JSON.parse(rj) }));
      // And back into a full game (kept across page reloads: a game lasts a while).
      const gk = localStorage.getItem(GAME_KEY);
      if (gk) ws.send(JSON.stringify({ t: 'rejoinGame', ...JSON.parse(gk) }));
      for (const m of this.outbox.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMsg);
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      const inMatch = (!!this.state.game && !this.state.ended) || !!this.state.campaign;
      this.set({ status: 'offline', queued: false, room: null, error: inMatch ? 'Connection lost: reconnecting…' : this.state.error });
      // Keep trying while a match is on (our seat is held for a minute); otherwise wait to be asked.
      if (inMatch && this.hello && this.retry++ < 20) setTimeout(() => this.connect(this.hello!.name, this.hello!.look), 1500);
    };
  }
  disconnect() { const ws = this.ws; this.ws = null; ws?.close(); this.set({ status: 'offline', queued: false, room: null }); }
  /** Messages sent while the connection is still opening go out as soon as it's open. */
  private outbox: ClientMsg[] = [];
  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (this.ws?.readyState === WebSocket.CONNECTING) this.outbox.push(m);
  }
  /** Connect (as this browser's Soul Mage) if not connected already. */
  ensureConnected() {
    if (this.ws && this.ws.readyState <= 1) return;
    const p = loadProfile();
    this.connect(p?.name ?? 'Nameless', p?.look ?? DEFAULT_LOOK);
  }

  // ── Smooth playback of battles ──
  // The server sends a battle step by step at its own pace, but the network (and a busy server) can bunch the steps
  // up. Steps that carry animations are played back at least STEADY_MS apart, so they never pile onto each other;
  // if several are waiting, they're played faster to catch up. Steps without animations go straight through.
  private playQueue: ServerMsg[] = [];
  private playTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPlayed = 0;
  private lastHadFx = false;
  /** The player has left the match on screen: ignore its stragglers until the next match starts. */
  private leftMatch = false;
  private playback(m: ServerMsg) { this.playQueue.push(m); this.pump(); }
  private pump() {
    if (this.playTimer) return;
    while (this.playQueue.length) {
      const gap = this.playQueue.length > 4 ? CATCH_UP_MS : STEADY_MS;
      const wait = this.lastHadFx ? this.lastPlayed + gap - performance.now() : 0;
      if (wait > 0) { this.playTimer = setTimeout(() => { this.playTimer = null; this.pump(); }, wait); return; }
      const m = this.playQueue.shift()!;
      this.lastPlayed = performance.now();
      this.lastHadFx = m.t === 'state' && m.fx.length > 0;
      this.onMessage(m, true);
    }
  }
  /** Play everything still waiting at once (a new match is starting). */
  private drain() {
    if (this.playTimer) { clearTimeout(this.playTimer); this.playTimer = null; }
    for (const m of this.playQueue.splice(0)) this.onMessage(m, true);
    this.lastHadFx = false;
  }

  private onMessage(m: ServerMsg, played = false) {
    if (!played && (m.t === 'state' || m.t === 'ended' || m.t === 'watchState' || m.t === 'watchEnded')) { this.playback(m); return; }
    if (m.t === 'match') { this.drain(); this.leftMatch = false; if (this.state.watching) this.set({ watching: null }); }
    if (m.t === 'watchStart') this.drain();
    switch (m.t) {
      case 'welcome': this.set({ status: 'online', error: null }); break;
      case 'queued': this.set({ queued: true, room: null, error: null }); break;
      case 'room': this.set({ room: m.code, queued: false, error: null }); break;
      case 'error': this.set({ error: m.msg }); break;
      case 'match':
        sessionStorage.setItem(REJOIN_KEY, JSON.stringify({ matchId: m.matchId, seatKey: m.seatKey }));
        this.set({ queued: false, room: null, error: null, you: m.you, opp: m.opp, ended: null, game: this.state.game && !this.state.ended ? this.state.game : null,
          matchInfo: m.title || m.theme || m.oppSprite ? { title: m.title, theme: m.theme, oppSprite: m.oppSprite, souls: m.souls } : null });
        break;
      case 'lobby': this.set({ lobby: m.lobby, error: null }); break;
      case 'game': {
        localStorage.setItem(GAME_KEY, JSON.stringify({ gameId: m.gameId, key: m.key, solo: !!m.solo }));
        let c = this.state.campaign;
        if (!c || c.gameId !== m.gameId) { c = new OnlineCampaign((a) => this.send({ t: 'gameAction', action: a }), m.gameId, m.view, m.me); this.set({ campaign: c, lobby: null }); }
        c.solo = !!m.solo;
        c.watch = (id) => this.watch(id);
        c.applyView(m.view, m.me, m.timer, m.absent, m.live);
        { const a = currentAccount(); if (m.solo && a && !a.hasSolo) setAccount({ ...a, hasSolo: true }); }
        break;
      }
      case 'gameOver': {
        // No game to return to: if it was (or we were asking for) the saved solo game, there's no save after all.
        let wasSolo = true;
        try { const k = localStorage.getItem(GAME_KEY); if (k) wasSolo = !!JSON.parse(k).solo; } catch { /* none */ }
        const a = currentAccount();
        if (a?.hasSolo && wasSolo && !this.state.campaign?.online) setAccount({ ...a, hasSolo: false });
        localStorage.removeItem(GAME_KEY);
        this.set({ campaign: null, lobby: null });
        break;
      }
      case 'account': setAccount(m.me); break;
      case 'state': {
        if (this.leftMatch) break;
        let g = this.state.game;
        if (!g || this.state.ended) { g = new OnlineGame(this, m.s); this.set({ game: g, ended: null }); }
        g.apply(m);
        break;
      }
      case 'watchStart':
        this.set({ watching: { game: null, matchId: m.matchId, title: m.title, theme: m.theme, oppSprite: m.oppSprite, souls: m.souls, looks: m.looks, ended: false } });
        break;
      case 'watchState': {
        const w = this.state.watching;
        if (!w) break;
        let g = w.game;
        if (!g) { g = new OnlineGame(this, m.s, true); this.set({ watching: { ...w, game: g } }); }
        g.apply({ s: m.s, fx: m.fx, prompt: null, busy: m.busy, draw: 'none' });
        break;
      }
      case 'watchEnded': {
        const w = this.state.watching;
        // Refused, or over before anything was seen: back to the game. Otherwise the result shows on the board.
        if (w) this.set({ watching: w.game ? { ...w, ended: true } : null });
        break;
      }
      case 'ended':
        sessionStorage.removeItem(REJOIN_KEY);
        if (this.leftMatch) break;
        this.set({ ended: { winner: m.winner, reason: m.reason } });
        break;
    }
  }

  findMatch(deck: string[]) { this.send({ t: 'queue', deck }); }
  hostRoom(deck: string[]) { this.send({ t: 'createRoom', deck }); }
  joinRoom(code: string, deck: string[]) { this.send({ t: 'joinRoom', code, deck }); }
  cancel() { this.send({ t: this.state.room ? 'cancelRoom' : 'cancelQueue' }); this.set({ queued: false, room: null }); }
  /** Back to the lobby (or the game) after a match. */
  leaveMatch() {
    if (this.state.game && !this.state.ended) this.send({ t: 'leave' });
    sessionStorage.removeItem(REJOIN_KEY);
    // The match's last updates (and its result) may still be on their way: they must not bring it back on screen.
    this.leftMatch = true;
    if (this.playTimer) { clearTimeout(this.playTimer); this.playTimer = null; }
    this.playQueue = [];
    this.set({ game: null, ended: null, opp: null, matchInfo: null });
  }
  // ── full games ──
  /** Watch another player's match in this game. */
  watch(matchId: string) { this.send({ t: 'watch', matchId }); }
  /** Stop watching: back to the game. */
  stopWatching() {
    if (this.state.watching && !this.state.watching.ended) this.send({ t: 'unwatch' });
    if (this.playTimer) { clearTimeout(this.playTimer); this.playTimer = null; }
    this.playQueue = this.playQueue.filter((q) => q.t !== 'watchState' && q.t !== 'watchEnded');
    this.set({ watching: null });
    this.pump();
  }
  hostGame(seats: number) { this.send({ t: 'hostGame', seats }); }
  joinGame(code: string) { this.send({ t: 'joinGame', code }); }
  quickGame() { this.send({ t: 'quickGame' }); }
  startGame() { this.send({ t: 'startGame' }); }
  /** Leave the lobby, or leave a game for good (a bot takes your seat). Leaving a finished game just closes it. */
  leaveGame() {
    this.send({ t: 'leaveGame' });
    // Leaving your solo game gives it up.
    const a = currentAccount();
    if (a?.hasSolo && this.state.campaign?.solo) setAccount({ ...a, hasSolo: false });
    localStorage.removeItem(GAME_KEY);
    if (this.state.watching) this.stopWatching();
    this.set({ lobby: null, campaign: null });
  }
  /** Is there a game this browser can return to? */
  hasGame() { return !!localStorage.getItem(GAME_KEY); }
  // ── solo games on the server (signed in) ──
  soloGame(seats: number) { this.ensureConnected(); this.send({ t: 'soloGame', seats }); }
  resumeSolo() { this.ensureConnected(); this.send({ t: 'resumeSolo' }); }
  /** Give up the saved solo game. */
  abandonSolo() {
    this.ensureConnected();
    this.send({ t: 'abandonSolo' });
    try { if (JSON.parse(localStorage.getItem(GAME_KEY) ?? '{}').solo) localStorage.removeItem(GAME_KEY); } catch { /* none */ }
    const a = currentAccount();
    if (a) setAccount({ ...a, hasSolo: false });
    this.set({ campaign: null });
  }
}

export const connection = new Connection();
export function useOnline(): OnlineState {
  const [s, setS] = useState(connection.state);
  useEffect(() => connection.subscribe(() => setS(connection.state)), []);
  return s;
}
