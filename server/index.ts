// The Hollowlands online server: one WebSocket endpoint (/ws) for duels and full games, and the built game (dist/).
//
// The server is authoritative: every match and every game runs here, and each player is sent only their own view
// (src/net/view.ts, src/net/campaign-view.ts). Every action and answer is checked before it's applied, so a modified
// browser can't break the rules or see hidden cards.
//   npm run server            (development: port 8787; the Vite dev server proxies /ws to it)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import { validateDeck } from '../src/game/decks';
import type { PlayerId } from '../src/game/types';
import { DEFAULT_LOOK } from '../src/campaign/profile';
import { ROOM_CODE_LETTERS, type ClientMsg } from '../src/net/protocol';
import { type Client, log, send } from './common';
import { NetMatch, matches, validAnswer, RECONNECT_SECONDS } from './match';
import { GameHost, GameLobby, MAX_SEATS, MIN_SEATS, games, lobbies, newLobbyCode, soloGames, timing } from './game-host';
import { canPlayDeck, flushAccounts, loadAccounts, loadSolo, meView, saveSolo } from './accounts';
import { accountOf, handleApi, onAccountChanged } from './http-api';

// On your own computer, settings can live in a private .env file (on Render, set them under Environment).
try { if (fs.existsSync('.env')) process.loadEnvFile('.env'); } catch (e) { console.error('Could not read .env:', (e as Error).message); }
const PORT = Number(process.env.PORT ?? 8787);
const DIST = path.resolve(process.env.DIST_DIR ?? 'dist');

// ───── duels: matchmaking and room codes ─────
let queue: Client[] = [];
const rooms = new Map<string, Client>();
const newCode = () => { for (;;) { const c = Array.from({ length: 5 }, () => ROOM_CODE_LETTERS[crypto.randomInt(ROOM_CODE_LETTERS.length)]).join(''); if (!rooms.has(c) && !lobbies.has(c)) return c; } };
function deckOk(c: Client, deck: unknown): deck is string[] {
  const errs = Array.isArray(deck) && deck.every((x) => typeof x === 'string') ? validateDeck(deck) : ['That deck is not readable.'];
  // Online, a deck must be one of the ready-made decks or made from cards the player's account owns.
  if (!errs.length && !canPlayDeck(c.account, deck as string[])) {
    errs.push(c.account ? 'your account does not own every card in it.' : 'sign in to play your own decks online (without an account, only the ready-made decks).');
  }
  if (errs.length) send(c, { t: 'error', msg: `That deck can't be used online: ${errs[0]}` });
  return !errs.length;
}
const startDuel = (a: Client, da: string[], b: Client, db: string[]) =>
  new NetMatch({ seats: [a, b], decks: [da, db], names: [a.name, b.name], looks: [a.look, b.look], onAbandon: 'concede', actionMs: timing.action });
function leaveDuelLobby(c: Client) {
  queue = queue.filter((x) => x !== c);
  if (c.room) { rooms.delete(c.room); c.room = undefined; }
  c.queuedDeck = undefined;
}
const busy = (c: Client) => !!c.match || !!c.game;

function onMessage(c: Client, m: ClientMsg) {
  switch (m.t) {
    case 'hello':
      c.name = String(m.name ?? '').replace(/[^\p{L}\p{N} '_-]/gu, '').trim().slice(0, 20) || 'Nameless';
      c.look = m.look && typeof m.look === 'object' ? m.look : DEFAULT_LOOK;
      send(c, { t: 'welcome' });
      return;
    // ── duels ──
    case 'queue': {
      if (busy(c) || !deckOk(c, m.deck)) return;
      leaveDuelLobby(c);
      const other = queue.shift();
      if (other && other.queuedDeck) { const d = other.queuedDeck; leaveDuelLobby(other); startDuel(other, d, c, m.deck); return; }
      c.queuedDeck = m.deck; queue.push(c);
      send(c, { t: 'queued', waiting: queue.length });
      return;
    }
    case 'cancelQueue': case 'cancelRoom': leaveDuelLobby(c); return;
    case 'createRoom': {
      if (busy(c) || !deckOk(c, m.deck)) return;
      leaveDuelLobby(c);
      c.room = newCode(); c.queuedDeck = m.deck; rooms.set(c.room, c);
      send(c, { t: 'room', code: c.room });
      return;
    }
    case 'joinRoom': {
      if (busy(c) || !deckOk(c, m.deck)) return;
      const code = String(m.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const host = rooms.get(code);
      if (!host || host === c || !host.queuedDeck) { send(c, { t: 'error', msg: `No duel is waiting with the code ${code || '(none)'}.` }); return; }
      const d = host.queuedDeck;
      leaveDuelLobby(host); leaveDuelLobby(c);
      startDuel(host, d, c, m.deck);
      return;
    }
    // ── in a match (a duel, or a battle inside a game) ──
    case 'action': if (c.match && c.seat !== undefined && m.action && typeof m.action === 'object') c.match.act(c.seat, m.action); return;
    case 'answer': if (c.match && c.seat !== undefined) c.match.answer(c.seat, m.v); return;
    case 'rejoin': {
      const mt = matches.get(String(m.matchId));
      const p = mt ? mt.keys.indexOf(String(m.seatKey)) : -1;
      if (!mt || p < 0 || mt.over || !mt.rejoin(p as PlayerId, c)) send(c, { t: 'error', msg: 'That match is over.' });
      return;
    }
    case 'leave':
      leaveDuelLobby(c);
      // Leaving a plain duel concedes it. (Inside a game, a battle can't be walked away from: the clock runs.)
      if (c.match && c.seat !== undefined && !c.game) { c.match.g.concede(c.seat); c.match.flush(); }
      return;
    // ── full games ──
    case 'hostGame': {
      if (busy(c)) return;
      leaveAll(c);
      const seats = Math.min(MAX_SEATS, Math.max(MIN_SEATS, Math.floor(Number(m.seats) || 6)));
      new GameLobby(newLobbyCode(), seats, c, false);
      return;
    }
    case 'joinGame': {
      if (busy(c)) return;
      const code = String(m.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const lb = lobbies.get(code);
      if (!lb) { send(c, { t: 'error', msg: `No game is gathering with the code ${code || '(none)'}.` }); return; }
      if (lb.members.length >= lb.seats) { send(c, { t: 'error', msg: 'That game is full.' }); return; }
      leaveAll(c);
      lb.add(c);
      return;
    }
    case 'quickGame': {
      if (busy(c)) return;
      leaveAll(c);
      const open = [...lobbies.values()].find((l) => l.quick && l.members.length < l.seats);
      if (open) open.add(c); else new GameLobby(newLobbyCode(), MAX_SEATS, c, true);
      return;
    }
    case 'startGame': if (c.lobby && c.lobby.host === c) c.lobby.start(); return;
    case 'leaveGame':
      if (c.lobby) c.lobby.remove(c);
      else if (c.game && c.gameSeat !== undefined) { c.game.leave(c.gameSeat); send(c, { t: 'gameOver' }); }
      return;
    case 'gameAction': if (c.game && c.gameSeat !== undefined && m.action && typeof m.action === 'object') c.game.act(c.gameSeat, m.action); return;
    case 'watch': if (c.game && c.gameSeat !== undefined && !c.match) c.game.watch(c.gameSeat, c, String(m.matchId)); return;
    case 'unwatch': c.watching?.unwatch(c); return;
    case 'rejoinGame': {
      const g = games.get(String(m.gameId));
      const seat = g ? g.keys.indexOf(String(m.key)) : -1;
      if (g && seat >= 0) { g.rejoin(seat, c); return; }
      // A solo game that was put away while its player was gone picks up again from its save.
      if (m.solo && c.account && resumeSolo(c)) return;
      send(c, { t: 'gameOver' });
      return;
    }
    // ── solo games (signed in) ──
    case 'soloGame': {
      if (busy(c)) return;
      if (!c.account) { send(c, { t: 'error', msg: 'Sign in to play a game on your account.' }); return; }
      leaveAll(c);
      soloGames.get(c.account.id)?.leave(0); // a new game replaces the old one
      const seats = Math.min(MAX_SEATS, Math.max(4, Math.floor(Number(m.seats) || 6)));
      new GameHost([c], seats, { solo: true });
      return;
    }
    case 'resumeSolo': if (!busy(c) && c.account && !resumeSolo(c)) send(c, { t: 'gameOver' }); return;
    case 'abandonSolo': {
      if (!c.account) return;
      const g = soloGames.get(c.account.id);
      if (g) g.leave(0); else saveSolo(c.account, null);
      if (c.game === g) { c.game = undefined; c.gameSeat = undefined; }
      send(c, { t: 'account', me: meView(c.account) });
      return;
    }
  }
}
function leaveAll(c: Client) { leaveDuelLobby(c); if (c.lobby) c.lobby.remove(c); }
/** Back into this account's solo game: the running one, or its save. */
function resumeSolo(c: Client): boolean {
  const a = c.account!;
  const running = soloGames.get(a.id);
  if (running) { running.rejoin(0, c); return true; }
  const saved = loadSolo(a);
  if (!saved) return false;
  try { new GameHost([c], 0, { solo: true, state: JSON.parse(saved) }); return true; } catch (e) { log('could not resume a solo game', e); saveSolo(a, null); return false; }
}

// ───── HTTP (the built game) and the WebSocket endpoint ─────
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.otf': 'font/otf', '.ttf': 'font/ttf', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg' };
const server = http.createServer((req, res) => {
  if (req.url === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (req.url?.startsWith('/api/') || req.url?.startsWith('/auth/')) {
    handleApi(req, res).then((done) => { if (!done) { res.writeHead(404); res.end(); } }).catch((e) => { log('api failed', e); if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  serveStatic(req, res);
});

// ───── the built game: cached by browsers (and Cloudflare, in front of Render) so art loads once ─────
// Files with a content hash in their name (dist/assets) never change: cached for a year. Art and other files are
// cached for a week and checked by ETag after that (a redeploy with new art gives new ETags). index.html is always
// checked, so a new build is picked up at once. Text files are gzipped once and kept in memory.
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg']);
const gzipped = new Map<string, { etag: string; body: Buffer }>();
function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  let url: string;
  try { url = decodeURIComponent((req.url ?? '/').split('?')[0]); } catch { res.writeHead(400); res.end(); return; }
  let file = path.join(DIST, url);
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  let st = fs.statSync(file, { throwIfNoEntry: false });
  if (!st || st.isDirectory()) { file = path.join(DIST, 'index.html'); st = fs.statSync(file, { throwIfNoEntry: false }); }
  if (!st) { res.writeHead(404); res.end('Build the game first (npm run build).'); return; }
  const ext = path.extname(file);
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const rel = path.relative(DIST, file).split(path.sep).join('/');
  const headers: Record<string, string> = {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    ETag: etag,
    'Cache-Control': rel === 'index.html' ? 'no-cache' : rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=604800',
    Vary: 'Accept-Encoding',
  };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    let gz = gzipped.get(file);
    if (!gz || gz.etag !== etag) { gz = { etag, body: zlib.gzipSync(fs.readFileSync(file), { level: 9 }) }; gzipped.set(file, gz); }
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': String(gz.body.length) });
    res.end(req.method === 'HEAD' ? undefined : gz.body);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': String(st.size) });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}
// Compress messages (permessage-deflate, which browsers negotiate on their own). Each player gets the
// whole game view on every change, and consecutive views are nearly identical, so with the
// compressor's context kept between messages they shrink to a small fraction of their size.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024, perMessageDeflate: true });
const clients = new WeakMap<WebSocket, Client>();
wss.on('connection', (ws, req) => {
  const c: Client = { ws, name: 'Nameless', look: DEFAULT_LOOK, account: accountOf(req) };
  clients.set(ws, c);
  ws.on('message', (data) => {
    let m: ClientMsg;
    try { m = JSON.parse(String(data)); } catch { return; }
    try { onMessage(c, m); } catch (e) { log('error handling', m?.t, e); }
  });
  ws.on('close', () => {
    leaveAll(c);
    c.watching?.unwatch(c);
    if (c.game && c.gameSeat !== undefined) c.game.drop(c.gameSeat);
    else if (c.match && c.seat !== undefined) c.match.drop(c.seat);
  });
});
// An admin changed an account (dev test mode): its open connections get the new account at once.
onAccountChanged((a) => { for (const ws of wss.clients) { const c = clients.get(ws); if (c?.account?.id === a.id) send(c, { t: 'account', me: meView(a) }); } });
// Keep connections alive through proxies (Render closes idle sockets).
setInterval(() => { for (const ws of wss.clients) if (ws.readyState === WebSocket.OPEN) ws.ping(); }, 25_000);
// One broken match or game must never take the server down for everyone else.
process.on('unhandledRejection', (e) => log('unhandled rejection', e));
process.on('uncaughtException', (e) => log('uncaught exception', e));

// Failing to start (the port is taken, say) must stop the process loudly, not leave a server that does nothing.
server.on('error', (e) => { console.error('Server failed to start:', e.message); process.exit(1); });
// Accounts are loaded before anyone is let in. If storage can't be reached, the server refuses to start rather than
// run with empty accounts and overwrite everyone's cards.
if (process.env.NO_LISTEN !== '1') {
  loadAccounts().then(() => server.listen(PORT, () => log(`Hollowlands server on :${PORT}`)), (e) => { console.error('Could not load accounts:', e.message); process.exit(1); });
}
// On shutdown (a redeploy), solo games are saved and every account change is stored first.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    for (const g of soloGames.values()) g.keepSolo(true);
    flushAccounts().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 8000).unref();
  });
}
export { server, matches, validAnswer, games, timing, RECONNECT_SECONDS };
