// Full online games (the campaign) for 2 to 8 players, run entirely on the server.
//
// Each player gets their own view (src/net/campaign-view.ts) and can only act for their own seat. Every battle (a
// wild hollow, a champion duel, a standoff) runs as a server match against a bot or between two players.
//
// Keeping the game moving:
// - Every decision a player owes has a 1-minute clock. If it runs out, a bot makes that one decision for them and they
//   get a strike; after 3 strikes a bot takes their seat for the rest of the game.
// - Deck building after the draft and before each champion match has a 5-minute limit. Players home early from a run
//   build with no limit; the 5 minutes start when the last player is home.
import crypto from 'node:crypto';
import { Campaign, autoBuild, type Duel, PACK_SETS } from '../src/campaign/campaign';
import { creatureDeck } from '../src/campaign/regions';
import { WORLD, WORLD_REGIONS, type Exit } from '../src/campaign/world';
import { Rng } from '../src/campaign/rng';
import { getCard } from '../src/game/cards';
import type { PlayerId } from '../src/game/types';
import { campaignViewFor, type GameAction } from '../src/net/campaign-view';
import { ROOM_CODE_LETTERS, type LobbyView } from '../src/net/protocol';
import { type Client, log, send } from './common';
import { NetMatch } from './match';

export const ACTION_SECONDS = 60;
export const BUILD_SECONDS = 5 * 60;
export const STRIKES = 3;
export const MIN_SEATS = 2, MAX_SEATS = 8;
/** Timers can be shortened for tests. */
export const timing = { action: ACTION_SECONDS * 1000, build: BUILD_SECONDS * 1000, tick: 1000, afterDuels: 3000 };

// ───── lobbies: gathering players for a game ─────
export const lobbies = new Map<string, GameLobby>();
export const games = new Map<string, GameHost>();

export class GameLobby {
  members: Client[] = [];
  autoStart: ReturnType<typeof setTimeout> | null = null;
  constructor(public code: string, public seats: number, public host: Client, public quick: boolean) {
    lobbies.set(code, this);
    this.add(host);
  }
  add(c: Client) {
    if (this.members.includes(c)) return;
    this.members.push(c); c.lobby = this;
    // Quick games start when full, or 30 seconds after a second player arrives.
    if (this.quick && this.members.length >= this.seats) this.start();
    else if (this.quick && this.members.length >= 2 && !this.autoStart) this.autoStart = setTimeout(() => this.start(), 30_000);
    this.update();
  }
  remove(c: Client) {
    this.members = this.members.filter((m) => m !== c);
    c.lobby = undefined;
    send(c, { t: 'lobby', lobby: null });
    if (!this.members.length) { this.close(); return; }
    if (this.host === c) this.host = this.members[0];
    this.update();
  }
  view(c: Client): LobbyView {
    return { code: this.code, seats: this.seats, quick: this.quick, youHost: this.host === c, members: this.members.map((m) => ({ name: m.name, look: m.look, host: m === this.host })) };
  }
  update() { for (const m of this.members) send(m, { t: 'lobby', lobby: this.view(m) }); }
  close() { if (this.autoStart) clearTimeout(this.autoStart); lobbies.delete(this.code); }
  start() {
    if (!lobbies.has(this.code)) return;
    this.close();
    const members = [...this.members];
    for (const m of members) { m.lobby = undefined; send(m, { t: 'lobby', lobby: null }); }
    new GameHost(members, this.seats);
  }
}
export function newLobbyCode() {
  for (;;) { const c = Array.from({ length: 5 }, () => ROOM_CODE_LETTERS[crypto.randomInt(ROOM_CODE_LETTERS.length)]).join(''); if (!lobbies.has(c)) return c; }
}

// ───── a game in progress ─────
interface Wait { key: string; until: number; label: string; strike: boolean; act: () => void | Promise<void> }

export class GameHost {
  id = crypto.randomUUID();
  c: Campaign;
  seats: (Client | null)[];
  keys: string[];
  strikes: number[];
  absent: boolean[];
  /** The battle each seat is in right now. */
  battles = new Map<number, NetMatch>();
  /** Champion matches being played, by duel. */
  duelMatches = new Map<Duel, NetMatch>();
  /** Each seat's actions so far (any action restarts their 1-minute clock). */
  acted: number[];
  waits = new Map<number, Wait>();
  prepUntil = 0;
  private prepKey = '';
  private flushQueued = false;
  private ticker: ReturnType<typeof setInterval>;
  private finishing = '';
  private rng = new Rng(crypto.randomInt(2 ** 31));

  constructor(members: Client[], seatCount: number) {
    // Names must tell players apart.
    const names: string[] = [];
    for (const m of members) { let n = m.name, k = 2; while (names.includes(n)) n = `${m.name} ${k++}`; names.push(n); }
    this.c = Campaign.create({ players: Math.max(seatCount, members.length), humans: members.map((m, i) => ({ name: names[i], look: m.look })) });
    // Prize cards are recorded by the server, never by a browser (until accounts exist, each player's browser keeps
    // its own copy of what it was sent).
    this.c.onPrize = () => {};
    this.c.onFinished = () => {};
    this.seats = members.map((m) => m);
    this.keys = members.map(() => crypto.randomBytes(16).toString('hex'));
    this.strikes = members.map(() => 0);
    this.absent = members.map(() => false);
    this.acted = members.map(() => 0);
    members.forEach((m, seat) => { m.game = this; m.gameSeat = seat; });
    this.c.subscribe(() => this.changed());
    games.set(this.id, this);
    this.ticker = setInterval(() => this.tick(), timing.tick);
    log('game', this.id.slice(0, 8), `${members.length} players + ${this.c.s.players.length - members.length} bots`);
    this.changed();
  }

  get over() { return this.c.s.phase === 'over'; }
  isHumanSeat(seat: number) { return seat >= 0 && seat < this.seats.length; }

  /** Something changed: tell everyone, then do whatever the game needs next (bots, matches, clocks). */
  changed() {
    if (this.flushQueued) return;
    this.flushQueued = true;
    setImmediate(() => {
      this.flushQueued = false;
      try { this.drive(); } catch (e) { log('game drive failed', e); }
      this.flush();
    });
  }
  flush() {
    const now = Date.now();
    this.seats.forEach((cl, seat) => {
      if (!cl) return;
      const w = this.waits.get(seat);
      const prep = this.prepUntil && (this.c.s.phase === 'prep' || this.c.s.phase === 'build') && !this.c.player(seat).ready;
      const timer = w ? { label: w.label, left: Math.max(0, Math.ceil((w.until - now) / 1000)) }
        : prep ? { label: 'Deck building', left: Math.max(0, Math.ceil((this.prepUntil - now) / 1000)) } : null;
      send(cl, { t: 'game', gameId: this.id, key: this.keys[seat], me: seat, view: campaignViewFor(this.c.s, seat), timer, absent: this.absent[seat] });
    });
  }

  // ───── what each player may do ─────
  act(seat: number, a: GameAction) {
    const c = this.c;
    if (!this.isHumanSeat(seat) || this.absent[seat] || !a || typeof a !== 'object') return;
    const p = c.player(seat);
    const str = (x: unknown) => (typeof x === 'string' ? x : '');
    const int = (x: unknown) => (Number.isInteger(x) ? (x as number) : -1);
    const inRun = (c.s.phase === 'region' || c.s.phase === 'explore') && !!p.run && !p.recalled && !this.battles.has(seat);
    switch (a.fn) {
      case 'draftPick': c.draftPick(int(a.idx), seat); break;
      case 'setBuild': if (c.canBuild(seat) && !p.ready && Array.isArray(a.cards) && a.cards.every((x) => typeof x === 'string')) c.setBuild(seat, a.cards); break;
      case 'finishBuild': c.finishBuild(seat); break;
      case 'chooseRegion':
        if ((c.s.phase === 'region' || c.s.phase === 'explore') && !p.run && WORLD_REGIONS.includes(a.region)) c.chooseRegion(seat, a.region);
        break;
      case 'travel': if (inRun && ['left', 'right', 'up', 'down'].includes(str(a.exit))) c.travel(seat, a.exit as Exit); break;
      case 'bind': if (inRun) c.bind(seat, int(a.key)); break;
      case 'engage': {
        if (!inRun) break;
        const o = a.opts && typeof a.opts === 'object' ? a.opts : {};
        const opts = { spell: typeof o.spell === 'string' ? o.spell : undefined, force: o.force === true, creature: typeof o.creature === 'string' ? o.creature : undefined, stake: Number.isInteger(o.stake) ? o.stake : undefined };
        if (!c.canEngage(seat, int(a.idx), opts)) c.engage(seat, int(a.idx), opts);
        break;
      }
      case 'pickSpell': if (p.run?.pending.some((x) => x.kind === 'spellChoice' && x.options.includes(str(a.cardId)))) c.pickSpell(seat, str(a.cardId)); break;
      case 'removeCard': if (p.run?.pending.some((x) => x.kind === 'purge') && p.deck.includes(str(a.cardId))) c.removeCard(seat, str(a.cardId)); break;
      case 'returnHome': if (inRun && !p.run!.pending.length) c.returnHome(seat); break;
      case 'recall': c.recall(seat); break;
      case 'learn': c.learn(seat, str(a.id) as never); break;
      case 'conjure': c.conjure(seat, str(a.cardId)); break;
      case 'battle': this.startBattle(seat, int(a.key), int(a.wager)); break;
      case 'duel': break; // duels start by themselves once deck building is over
      case 'openPrize': if (PACK_SETS.includes(a.set)) c.openPrize(a.set, seat); break;
      case 'finishPrizes': c.finishPrizes(seat); break;
    }
    this.acted[seat]++;
    this.changed();
  }

  /** Battle a wild hollow: the player against a bot playing the hollow's deck. */
  startBattle(seat: number, key: number, wager: number) {
    const c = this.c, p = c.player(seat);
    if (this.battles.has(seat) || !p.run || p.recalled || !c.deckReady(seat)) return;
    const e = c.here(p).creatures.find((x) => x.key === key);
    const b = e && c.startBattle(seat, key, wager);
    if (!e || !b) return;
    const scene = WORLD[p.run.scene];
    const m = this.newMatch([seat, 'bot'], [c.deckFor(seat), b.deck], [p.name, b.name], `Battle: ${getCard(e.cardId).name} · ${wager} soul wagered`, scene.region, `sprites/${e.cardId}.png`, (w) => {
      this.battles.delete(seat);
      c.endBattle(seat, key, wager, w === 'draw' || w === null ? 'draw' : w === 0);
      this.changed();
    });
    this.battles.set(seat, m);
  }

  private newMatch(sides: [number, number | 'bot'], decks: [string[], string[]], names: [string, string], title: string, theme: string | undefined, oppSprite: string | undefined, onEnd: (w: PlayerId | 'draw' | null) => void) {
    const seatOf = (x: number | 'bot'): Client | 'bot' => (x === 'bot' || this.absent[x] ? 'bot' : this.seats[x] ?? 'bot');
    const look = (x: number | 'bot') => (x === 'bot' ? this.c.player(0).look! : this.c.player(x).look!);
    const m = new NetMatch({
      seats: [seatOf(sides[0]), seatOf(sides[1])], decks, names, looks: [look(sides[0]), sides[1] === 'bot' ? look(sides[0]) : look(sides[1])],
      extras: [{ title, theme, oppSprite }, { title, theme }],
      // A dropped player's turns run on the 1-minute clock like anyone's; after 3 strikes a bot finishes for them.
      onAbandon: 'bot',
      actionMs: timing.action,
      onTimeout: (p) => this.strike(sides[p] as number),
      onEnd,
    });
    // A disconnected player's seat in this match waits for them (and their clock keeps running).
    sides.forEach((x, k) => { if (x !== 'bot' && !this.absent[x] && !this.seats[x]) m.drop(k as PlayerId); });
    return m;
  }

  /** A player's clock ran out: a strike, and after three, a bot takes their seat for the rest of the game. */
  strike(seat: number): boolean {
    if (!this.isHumanSeat(seat) || this.absent[seat]) return true;
    this.strikes[seat]++;
    log('strike', this.c.player(seat).name, this.strikes[seat]);
    if (this.strikes[seat] >= STRIKES) {
      this.absent[seat] = true;
      this.c.log(`${this.c.player(seat).name} has been away too long: a bot takes their seat.`);
      for (const m of [this.battles.get(seat), ...this.duelMatches.values()]) {
        if (!m) continue;
        const k = m.o.names.indexOf(this.c.player(seat).name);
        if (k >= 0) m.botTakeover(k as PlayerId);
      }
      this.changed();
      return true;
    }
    this.changed();
    return false;
  }

  // ───── moving the game along ─────
  private drive() {
    const c = this.c, s = c.s;
    // Deck building's 5 minutes: after the draft, and once the last player is home before a champion match.
    const pk = s.phase === 'build' ? `build` : s.phase === 'prep' ? `prep:${s.round}:${s.prepFor}:${s.bracket.length}:${s.finalists.length}` : '';
    if (pk !== this.prepKey) { this.prepKey = pk; this.prepUntil = pk ? Date.now() + timing.build : 0; }
    // Players a bot has replaced are ready at once.
    if (s.phase === 'build' || s.phase === 'prep') for (const p of c.humans) if (this.absent[p.seat] && !p.ready) { if (!c.deckReady(p.seat)) p.build = autoBuild(p.deck); c.finishBuild(p.seat); }
    // The bots' runs, while the humans build.
    if (s.phase === 'prep' && s.botsDone !== s.round) void c.runBots();
    // Champion matches start by themselves; bot-only duels are simulated.
    if (s.phase === 'duels' || s.phase === 'finals') this.driveDuels(s.phase === 'finals' ? s.bracket : s.duels, s.phase === 'finals');
    this.updateWaits();
    if (this.over) this.end();
  }

  private driveDuels(list: Duel[], finals: boolean) {
    const c = this.c;
    void c.simulateDuels(list);
    for (const d of list) {
      if (d.winner !== null || !d.human || d.b === null || this.duelMatches.has(d)) continue;
      const a = d.a, b = d.b;
      const human = (x: number) => c.player(x).human;
      const m = this.newMatch([a, human(b) ? b : 'bot'], [c.deckFor(a), c.deckFor(b)], [c.player(a).name, c.player(b).name],
        `${finals ? 'Standoff' : `Round ${c.s.round} champion duel`}: ${c.player(a).name} vs ${c.player(b).name}`, undefined, undefined, (w) => {
          this.duelMatches.delete(d);
          if (finals && (w === 'draw' || w === null)) { this.changed(); return; } // a standoff can't end in a draw: fight again
          c.recordHumanDuel(list, w === 'draw' || w === null ? 'draw' : w === 0 ? a : b, a);
          this.changed();
        });
      if (!human(b)) {
        // A human against a bot: the bot's side shows the bot's own Soul Mage.
        m.o.looks[1] = c.player(b).look ?? m.o.looks[1];
      }
      this.duelMatches.set(d, m);
    }
    // Everyone has fought: on to the next round (or the next standoff round).
    const done = list.every((d) => d.winner !== null && (!finals || d.winner !== 'draw')) && !this.duelMatches.size;
    const key = `${c.s.round}:${c.s.phase}:${list.length}:${c.s.finalists.length}`;
    if (done && this.finishing !== key) {
      this.finishing = key;
      setTimeout(() => { if (finals) c.finishBracketRound(); else c.finishDuels(); this.changed(); }, timing.afterDuels);
    }
  }

  /** The decisions each player owes right now, each on a 1-minute clock (at once for a seat a bot has taken). */
  private updateWaits() {
    const c = this.c, s = c.s;
    for (let seat = 0; seat < this.seats.length; seat++) {
      const p = c.player(seat);
      let w: Omit<Wait, 'until'> | null = null;
      if (s.phase === 'draft' && s.draft?.chosen?.[seat] === null) {
        w = { key: `draft:${s.draft.round}:${s.draft.picks[seat].length}`, label: 'Pick a card', strike: true, act: () => { const d = s.draft!; c.draftPick(c.botPick(d.packs[seat], d.picks[seat]), seat); } };
      } else if ((s.phase === 'region' || s.phase === 'explore') && !p.recalled && !this.battles.has(seat)) {
        w = { key: `run:${s.round}:${this.acted[seat]}`, label: 'Your move', strike: true, act: () => this.botRunStep(seat) };
      } else if (s.phase === 'reward' && p.prizes && !p.prizesDone) {
        w = { key: `prize:${p.prizes.left}:${this.acted[seat]}`, label: p.prizes.left ? 'Open a pack' : 'Continue', strike: true, act: () => { if (p.prizes!.left) c.openPrize(PACK_SETS[this.rng.int(PACK_SETS.length)], seat); else c.finishPrizes(seat); } };
      }
      if (!w) { this.waits.delete(seat); continue; }
      const old = this.waits.get(seat);
      if (old?.key === w.key) continue;
      this.waits.set(seat, { ...w, until: Date.now() + (this.absent[seat] ? 0 : timing.action) });
    }
  }
  /** A bot takes one step of a run for this seat (or the whole rest of it, for a seat a bot has taken). */
  private async botRunStep(seat: number) {
    const c = this.c, p = c.player(seat);
    do {
      if (p.run?.done) { c.recall(seat); break; }
      if (!(await c.botStep(seat))) { if (p.run?.done) c.recall(seat); break; }
    } while (this.absent[seat] && !p.recalled);
    this.acted[seat]++;
    this.changed();
  }

  private tick() {
    const now = Date.now();
    for (const [seat, w] of [...this.waits]) {
      if (now < w.until) continue;
      this.waits.delete(seat);
      if (w.strike) this.strike(seat);
      Promise.resolve(w.act()).catch((e) => log('auto action failed', e)).finally(() => this.changed());
    }
    const s = this.c.s;
    if (this.prepUntil && now >= this.prepUntil && (s.phase === 'build' || s.phase === 'prep')) {
      this.prepUntil = 0;
      // Before the duels, the bots must also be back; forceReady waits for them.
      this.c.forceReady();
      this.changed();
    }
    // Keep everyone's clocks fresh once a second while one is running.
    if (this.waits.size || this.prepUntil) this.flush();
  }

  // ───── players coming and going ─────
  drop(seat: number) {
    this.seats[seat] = null;
    // Their seat stays theirs: the clocks keep running, and three strikes hand it to a bot.
    for (const m of [this.battles.get(seat), ...this.duelMatches.values()]) {
      const k = m?.o.names.indexOf(this.c.player(seat).name) ?? -1;
      if (m && k >= 0 && m.seats[k]) m.drop(k as PlayerId);
    }
  }
  rejoin(seat: number, cl: Client) {
    this.seats[seat] = cl; cl.game = this; cl.gameSeat = seat;
    for (const m of [this.battles.get(seat), ...this.duelMatches.values()]) {
      const k = m?.o.names.indexOf(this.c.player(seat).name) ?? -1;
      if (m && k >= 0 && !m.over) m.rejoin(k as PlayerId, cl);
    }
    this.flush();
  }
  /** A player leaves for good: a bot takes their seat. */
  leave(seat: number) {
    const cl = this.seats[seat];
    if (cl) { cl.game = undefined; cl.gameSeat = undefined; }
    this.seats[seat] = null;
    this.strikes[seat] = STRIKES - 1;
    this.strike(seat);
  }
  private ended = false;
  end() {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.ticker);
    log('game over', this.id.slice(0, 8));
    setTimeout(() => games.delete(this.id), 30 * 60_000);
  }
}

/** For tests: creature decks are built the same way as offline. */
export { creatureDeck };
