// The Hollowlands online server: one WebSocket endpoint (/ws) for duels, and the built game (dist/) over HTTP.
//
// The server is authoritative: every match runs here on the real engine, and each player is sent only their own
// view (see src/net/view.ts). Players can't see hidden cards, and every action and answer is checked here before the
// engine applies it, so a modified browser can't break the rules.
//   npm run server            (development: port 8787; the Vite dev server proxies /ws to it)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { Game } from '../src/game/engine';
import { validateDeck } from '../src/game/decks';
import type { Agent, Choice, PlayerId } from '../src/game/types';
import { DEFAULT_LOOK, type Look } from '../src/campaign/profile';
import { ROOM_CODE_LETTERS, type ClientMsg, type ServerMsg } from '../src/net/protocol';
import { actionFrom, answerFrom, choiceFor, flipLine, fxFor, viewFor, type Action } from '../src/net/view';

const PORT = Number(process.env.PORT ?? 8787);
const DIST = path.resolve(process.env.DIST_DIR ?? 'dist');
/** How long a dropped player has to come back before forfeiting. */
const RECONNECT_SECONDS = 60;
/** The engine's pace between visible steps (ms), so both players can follow the action. */
const PACE = 280;

interface Client {
  ws: WebSocket;
  name: string;
  look: Look;
  queuedDeck?: string[];
  room?: string;
  match?: NetMatch;
  seat?: PlayerId;
}
const send = (c: Client | null | undefined, m: ServerMsg) => { if (c && c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(m)); };
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ───── matches ─────
const matches = new Map<string, NetMatch>();

class NetMatch {
  id = crypto.randomUUID();
  keys: [string, string] = [crypto.randomBytes(16).toString('hex'), crypto.randomBytes(16).toString('hex')];
  g: Game;
  pending: [{ choice: Choice; resolve: (v: unknown) => void } | null, { choice: Choice; resolve: (v: unknown) => void } | null] = [null, null];
  lastFx: [number, number] = [0, 0];
  drawOffer: PlayerId | null = null;
  away: [ReturnType<typeof setTimeout> | null, ReturnType<typeof setTimeout> | null] = [null, null];
  awayUntil: [number, number] = [0, 0];
  over = false;
  private flushQueued = false;

  constructor(public seats: [Client | null, Client | null], decks: [string[], string[]], public names: [string, string], public looks: [Look, Look]) {
    const agent = (p: PlayerId): Agent => ({
      choose: (_g, _p, c) => new Promise((resolve) => { this.pending[p] = { choice: c, resolve }; this.flush(); }),
    });
    const first: PlayerId = Math.random() < 0.5 ? 0 : 1;
    this.g = Game.create({ decks, names, seed: crypto.randomInt(2 ** 31), first }, [agent(0), agent(1)], PACE);
    this.g.subscribe(() => this.flush());
    matches.set(this.id, this);
    seats.forEach((c, p) => {
      if (!c) return;
      c.match = this; c.seat = p as PlayerId;
      const o = 1 - p;
      send(c, { t: 'match', matchId: this.id, seatKey: this.keys[p], you: { name: names[p], look: looks[p] }, opp: { name: names[o], look: looks[o] } });
    });
    log('match', this.id.slice(0, 8), names.join(' vs '));
    void this.g.startAction().then(() => this.flush());
  }

  /** Send each connected player their view (coalesced: many engine updates in one tick become one message). */
  flush() {
    if (this.flushQueued) return;
    this.flushQueued = true;
    setImmediate(() => {
      this.flushQueued = false;
      const g = this.g;
      for (const p of [0, 1] as PlayerId[]) {
        const c = this.seats[p];
        const fresh = g.fx.filter((f) => f.id > this.lastFx[p]);
        if (fresh.length) this.lastFx[p] = fresh[fresh.length - 1].id;
        if (!c) continue;
        const pr = this.pending[p];
        const o = (1 - p) as PlayerId;
        send(c, {
          t: 'state', s: viewFor(g.s, p), fx: fresh.map((f) => fxFor(f, p)),
          prompt: pr ? choiceFor(pr.choice, p) : null, busy: g.busy,
          draw: this.drawOffer === null ? 'none' : this.drawOffer === p ? 'sent' : 'received',
          oppAway: this.away[o] ? Math.max(0, Math.ceil((this.awayUntil[o] - Date.now()) / 1000)) : undefined,
        });
      }
      if (g.s.winner !== null && !this.over) this.finish(g.s.winner === 'draw' ? 'draw' : 'win');
    });
  }

  finish(reason: string) {
    this.over = true;
    const w = this.g.s.winner;
    for (const p of [0, 1] as PlayerId[]) {
      const c = this.seats[p];
      // Each player hears the result from their own side (they are player 0 in their view).
      send(c, { t: 'ended', winner: w === null || w === 'draw' ? w : (w === p ? 0 : 1), reason });
      if (c) { c.match = undefined; c.seat = undefined; }
      if (this.away[p]) clearTimeout(this.away[p]!);
    }
    // Any choice still waiting is simply abandoned with the match (never answered with something the engine didn't offer).
    this.pending = [null, null];
    setTimeout(() => matches.delete(this.id), 5 * 60_000);
    log('match over', this.id.slice(0, 8), reason, w);
  }

  act(p: PlayerId, raw: Action) {
    const g = this.g;
    if (this.over) return;
    // Lines are turned for seat 1 only when the spell really targets a line (decided here, never by the browser).
    let a = raw;
    if (raw.kind === 'cast') {
      const iid = raw.iid;
      const inst = g.hand(p).find((i) => i.iid === iid) ?? g.pl(p).spells.find((i) => i.iid === iid) ?? g.pl(p).purgatory.find((i) => i.iid === iid);
      const line = !!inst && g.def(inst).target?.kind === 'line';
      a = { kind: 'cast', iid, target: typeof raw.target === 'number' ? raw.target : undefined, line };
    }
    a = actionFrom(a, p);
    switch (a.kind) {
      case 'summon': void g.summonAction(p, a.iid, a.pos, !!a.faceDown); break;
      case 'move': void g.moveAction(p, a.uid, a.dest); break;
      case 'command': void g.commandAction(p, a.uid); break;
      case 'cast': void g.castAction(p, a.iid, a.target); break;
      case 'advance': void g.advancePhase(p); break;
      case 'endTurn': void g.endTurnAction(p); break;
      case 'concede': g.concede(p); this.flush(); break;
      case 'offerDraw': this.drawOffer = p; this.flush(); break;
      case 'answerDraw':
        if (this.drawOffer === (1 - p)) { if (a.accept) g.agreeDraw(); this.drawOffer = null; this.flush(); }
        break;
    }
  }

  answer(p: PlayerId, v: unknown) {
    const pr = this.pending[p];
    if (!pr) return;
    const val = answerFrom(pr.choice, v, p);
    if (!validAnswer(pr.choice, val)) { log('rejected answer from', this.names[p], JSON.stringify(v)); this.flush(); return; }
    this.pending[p] = null;
    pr.resolve(val);
    this.flush();
  }

  drop(p: PlayerId) {
    if (this.over) return;
    this.seats[p] = null;
    this.awayUntil[p] = Date.now() + RECONNECT_SECONDS * 1000;
    this.away[p] = setTimeout(() => { if (!this.seats[p] && !this.over) { this.g.concede(p); this.flush(); } }, RECONNECT_SECONDS * 1000);
    this.flush();
  }
  rejoin(p: PlayerId, c: Client) {
    if (this.away[p]) { clearTimeout(this.away[p]!); this.away[p] = null; }
    this.seats[p] = c; c.match = this; c.seat = p;
    const o = (1 - p) as PlayerId;
    send(c, { t: 'match', matchId: this.id, seatKey: this.keys[p], you: { name: this.names[p], look: this.looks[p] }, opp: { name: this.names[o], look: this.looks[o] } });
    this.lastFx[p] = this.g.fx.length ? this.g.fx[this.g.fx.length - 1].id : 0; // don't replay old animations
    this.flush();
  }
}

/** An answer is only accepted if it is one of the options the engine offered (in the right shape). */
export function validAnswer(c: Choice, v: unknown): boolean {
  const ids = (xs: unknown) => Array.isArray(xs) && xs.every((x) => typeof x === 'number');
  switch (c.kind) {
    case 'yesno': return typeof v === 'boolean';
    case 'unit': return (v === null && !!c.optional) || (typeof v === 'number' && c.options.includes(v));
    case 'battleSpell': return v === null || (typeof v === 'number' && c.options.includes(v));
    case 'option': return (v === null && !!c.optional) || (typeof v === 'string' && c.options.includes(v));
    case 'space': return (v === null && !!c.optional) || (!!v && typeof v === 'object' && c.options.some((o) => o.r === (v as { r: number }).r && o.c === (v as { c: number }).c));
    case 'units': return ids(v) && new Set(v as number[]).size === (v as number[]).length && (v as number[]).every((x) => c.options.includes(x)) && (v as number[]).length >= c.min && (v as number[]).length <= c.max;
    case 'cards': return ids(v) && new Set(v as number[]).size === (v as number[]).length && (v as number[]).every((x) => c.options.some((o) => o.iid === x)) && (v as number[]).length >= c.min && (v as number[]).length <= c.max;
  }
}

// ───── lobby: matchmaking and room codes ─────
let queue: Client[] = [];
const rooms = new Map<string, Client>();
const newCode = () => { for (;;) { const c = Array.from({ length: 5 }, () => ROOM_CODE_LETTERS[crypto.randomInt(ROOM_CODE_LETTERS.length)]).join(''); if (!rooms.has(c)) return c; } };
function deckOk(c: Client, deck: unknown): deck is string[] {
  const errs = Array.isArray(deck) && deck.every((x) => typeof x === 'string') ? validateDeck(deck) : ['That deck is not readable.'];
  if (errs.length) send(c, { t: 'error', msg: `That deck can't be used online: ${errs[0]}` });
  return !errs.length;
}
const start = (a: Client, da: string[], b: Client, db: string[]) => new NetMatch([a, b], [da, db], [a.name, b.name], [a.look, b.look]);
function leaveLobby(c: Client) {
  queue = queue.filter((x) => x !== c);
  if (c.room) { rooms.delete(c.room); c.room = undefined; }
  c.queuedDeck = undefined;
}

function onMessage(c: Client, m: ClientMsg) {
  switch (m.t) {
    case 'hello':
      c.name = String(m.name ?? '').replace(/[^\p{L}\p{N} '_-]/gu, '').trim().slice(0, 20) || 'Nameless';
      c.look = m.look && typeof m.look === 'object' ? m.look : DEFAULT_LOOK;
      send(c, { t: 'welcome' });
      return;
    case 'queue': {
      if (c.match || !deckOk(c, m.deck)) return;
      leaveLobby(c);
      const other = queue.shift();
      if (other && other.queuedDeck) { const d = other.queuedDeck; leaveLobby(other); start(other, d, c, m.deck); return; }
      c.queuedDeck = m.deck; queue.push(c);
      send(c, { t: 'queued', waiting: queue.length });
      return;
    }
    case 'cancelQueue': case 'cancelRoom': leaveLobby(c); return;
    case 'createRoom': {
      if (c.match || !deckOk(c, m.deck)) return;
      leaveLobby(c);
      c.room = newCode(); c.queuedDeck = m.deck; rooms.set(c.room, c);
      send(c, { t: 'room', code: c.room });
      return;
    }
    case 'joinRoom': {
      if (c.match || !deckOk(c, m.deck)) return;
      const code = String(m.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const host = rooms.get(code);
      if (!host || host === c || !host.queuedDeck) { send(c, { t: 'error', msg: `No duel is waiting with the code ${code || '(none)'}.` }); return; }
      const d = host.queuedDeck;
      leaveLobby(host); leaveLobby(c);
      start(host, d, c, m.deck);
      return;
    }
    case 'action': if (c.match && c.seat !== undefined && m.action && typeof m.action === 'object') c.match.act(c.seat, m.action); return;
    case 'answer': if (c.match && c.seat !== undefined) c.match.answer(c.seat, m.v); return;
    case 'rejoin': {
      const mt = matches.get(String(m.matchId));
      const p = mt ? mt.keys.indexOf(String(m.seatKey)) : -1;
      if (!mt || p < 0 || mt.over) { send(c, { t: 'error', msg: 'That match is over.' }); return; }
      mt.rejoin(p as PlayerId, c);
      return;
    }
    case 'leave':
      leaveLobby(c);
      if (c.match && c.seat !== undefined) { c.match.g.concede(c.seat); c.match.flush(); }
      return;
  }
}

// ───── HTTP (the built game) and the WebSocket endpoint ─────
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  let file = path.join(DIST, url);
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(404); res.end('Build the game first (npm run build).'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
wss.on('connection', (ws) => {
  const c: Client = { ws, name: 'Nameless', look: DEFAULT_LOOK };
  ws.on('message', (data) => {
    let m: ClientMsg;
    try { m = JSON.parse(String(data)); } catch { return; }
    try { onMessage(c, m); } catch (e) { log('error handling', m?.t, e); }
  });
  ws.on('close', () => {
    leaveLobby(c);
    if (c.match && c.seat !== undefined) c.match.drop(c.seat);
  });
});
// Keep connections alive through proxies (Render closes idle sockets).
setInterval(() => { for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.ping(); }, 25_000);

// One broken match must never take the server down for everyone else.
process.on('unhandledRejection', (e) => log('unhandled rejection', e));
process.on('uncaughtException', (e) => log('uncaught exception', e));

if (process.env.NO_LISTEN !== '1') server.listen(PORT, () => log(`Hollowlands server on :${PORT}`));
export { server, matches };
