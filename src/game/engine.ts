import { CARDS, REGION_NAMES, getCard } from './cards';
import type {
  Agent, Attachment, BattleOutcome, BattleSide, BattleSpellEffect, BattleState, CardDef, Choice, Fx, FxInput, GameState, Inst, Keyword, PlayerId, PlayerState, Pos, Region, SpellCtx, Unit,
} from './types';

export class GameOver extends Error {}

/** Kill Zone breaks needed to win. 1 = the first creature to cross the enemy back row wins. */
export const WIN_POINTS = 1;
/** Test mode: an empty deck stays empty. Purgatory is never shuffled back in, so you simply stop drawing. */
export const RECYCLE_PURGATORY = false;
/** Hand size you start with and refill to at the start of each turn (Spell Pool doesn't count). */
export const HAND_SIZE = 5;
export const TURN_LIMIT = 80;

export const other = (p: PlayerId) => (1 - p) as PlayerId;
export const fwd = (p: PlayerId) => (p === 0 ? -1 : 1);
export const backRow = (p: PlayerId) => (p === 0 ? 2 : 0);
/** The Kill Zone row player p scores in. */
export const scoreRow = (p: PlayerId) => (p === 0 ? -1 : 3);
export const inBoard = (x: Pos) => x.r >= 0 && x.r < 3 && x.c >= 0 && x.c < 3;
export const samePos = (a: Pos, b: Pos) => a.r === b.r && a.c === b.c;
export const dist = (a: Pos, b: Pos) => Math.abs(a.r - b.r) + Math.abs(a.c - b.c);
const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface PendingPrompt { p: PlayerId; choice: Choice; resolve: (v: any) => void }

export function nameWords(name: string) {
  return name.toLowerCase().split(/[\s-]+/).filter((w) => w && !['the', 'of'].includes(w));
}

export class Game {
  s: GameState;
  agents: [Agent, Agent];
  sim: boolean;
  /** Delay between visible steps (ms). 0 in simulations/tests. */
  pace: number;
  prompt: PendingPrompt | null = null;
  busy = false;
  /** Recent visual events for the UI (newest last). Simulations never record any. */
  fx: Fx[] = [];
  private fxSeq = 0;
  private battleSeq = 0;
  private listeners = new Set<() => void>();

  constructor(s: GameState, agents: [Agent, Agent], sim = false, pace = 0) {
    this.s = s;
    this.agents = agents;
    this.sim = sim;
    this.pace = pace;
  }

  /** How many cards a player draws up to each turn. */
  handSize(_p: PlayerId) { return HAND_SIZE; }
  /**
   * Home ground: every battle in the game is fought somewhere (the arena: a wild husk's region, or the Acropolis for
   * champion duels and constructed matches), and creatures from that region fight there at +HOME_BONUS Power.
   * (A game created without an arena, as in rules tests, has no home ground.)
   * ('Basics' is the Acropolis: the Acropolis husks are at home there.)
   */
  static HOME_BONUS = 1;
  /** Is this creature on its home ground in this battle? */
  atHome(u: Unit) { return !!this.s.arena && this.topDef(u).region === this.s.arena && this.topDef(u).type === 'creature'; }

  static create(opts: { decks: [string[], string[]]; names: [string, string]; seed: number; first: PlayerId; recycle?: [boolean, boolean]; arena?: Region }, agents: [Agent, Agent], pace = 0): Game {
    let id = 1;
    const mkPlayer = (name: string, deck: string[]): PlayerState => ({
      name, deck: deck.map((cardId) => ({ iid: id++, cardId })), hand: [], spells: [], purgatory: [], souls: [], banished: [],
      tempSouls: 0, spellDiscount: 0, points: 0, castThisTurn: 0,
    });
    const s: GameState = {
      players: [mkPlayer(opts.names[0], opts.decks[0]), mkPlayer(opts.names[1], opts.decks[1])],
      units: [], nextId: id, rng: opts.seed >>> 0 || 1, first: opts.first, active: opts.first, turn: 1,
      phase: 'cast', moved: false, summoned: false, deathsThisTurn: 0, battle: null, winner: null, log: [],
      ...(opts.recycle ? { recycle: opts.recycle } : {}),
      ...(opts.arena ? { arena: opts.arena } : {}),
    };
    const g = new Game(s, agents, false, pace);
    for (const p of [0, 1] as PlayerId[]) {
      g.shuffle(s.players[p].deck);
      for (let i = 0; i < g.handSize(p); i++) g.drawOne(p);
    }
    if (s.arena) g.log(`The battle is fought in ${REGION_NAMES[s.arena]}: its husks fight at +${Game.HOME_BONUS} Power.`);
    g.log(`${s.players[opts.first].name} go${opts.first === 0 ? '' : 'es'} first.`);
    return g;
  }

  clone(agents: [Agent, Agent]): Game {
    return new Game(structuredClone(this.s), agents, true, 0);
  }

  // ---------- plumbing ----------
  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  emit() { if (!this.sim) this.listeners.forEach((f) => f()); }
  log(msg: string) { this.s.log.push(msg); if (this.s.log.length > 400) this.s.log.shift(); }
  /** Per-player pacing multiplier (the bot's turns run slower so its plays can be read). */
  paceFor: [number, number] = [1, 1];
  async beat(ms = 1) { if (!this.sim && this.pace > 0) { this.emit(); await sleep(this.pace * ms * this.paceFor[this.s.active]); } }

  // ---------- visual events ----------
  pushFx(f: FxInput) {
    if (this.sim) return;
    this.fx.push({ ...f, id: ++this.fxSeq } as Fx);
    if (this.fx.length > 60) this.fx.shift();
    this.emit();
  }
  /** Banner for an action beyond the standard rules (extra move, free spell, out-of-turn summon…). */
  flash(title: string, text: string) { this.pushFx({ kind: 'flash', title, text }); }
  /** Battle-only Power change, shown as a popup on the creature. */
  addBattleMod(uid: number, n: number, label?: string) {
    const b = this.s.battle; const u = this.unit(uid);
    if (!b || !u || !n) return;
    b.mods[uid] = (b.mods[uid] ?? 0) + n;
    this.log(`${this.topDef(u).name} ${n >= 0 ? '+' : ''}${n} Power this battle${label ? ` (${label})` : ''}.`);
    this.pushFx({ kind: 'power', uid, delta: n, label: label ?? 'this battle' });
  }
  /** Lasting Power change, shown as a popup on the creature. */
  addBuff(u: Unit, n: number, label?: string) {
    if (!n) return;
    u.buff += n;
    this.log(`${this.topDef(u).name} gains ${n >= 0 ? '+' : ''}${n} Power${label ? ` (${label})` : ''}.`);
    this.pushFx({ kind: 'power', uid: u.uid, delta: n, label });
  }
  /** Power change until the end of the turn, shown as a popup on the creature. */
  addTurnBuff(u: Unit, n: number, label?: string) {
    if (!n) return;
    u.turnBuff = (u.turnBuff ?? 0) + n;
    this.log(`${this.topDef(u).name} gains ${n >= 0 ? '+' : ''}${n} Power this turn${label ? ` (${label})` : ''}.`);
    this.pushFx({ kind: 'power', uid: u.uid, delta: n, label: label ?? 'this turn' });
  }
  /** Creatures to mark when a spell is cast. */
  castTargets(p: PlayerId, d: CardDef, target: any): number[] {
    const b = this.s.battle;
    if (d.target?.kind === 'unit' && typeof target === 'number') return [target];
    if (d.target?.kind === 'line' && typeof target === 'number') return this.s.units.filter((u) => (target < 3 ? u.pos.c === target : u.pos.r === target - 3)).map((u) => u.uid);
    if (d.nullsBattle && b) return [b.attacker, b.defender].filter((uid) => this.unit(uid)); // Null Magic: over the two battling husks
    if (d.hits === 'all') return this.s.units.map((u) => u.uid);
    if (d.hits === 'own') return this.unitsOf(p).map((u) => u.uid);
    if (d.hits === 'enemy') { const e = this.enemyCombatant(p); return e ? [e.uid] : []; }
    if (d.hits === 'attacker') return b && this.unit(b.attacker) ? [b.attacker] : [];
    if (d.battle) { const u = this.combatant(p); return u ? [u.uid] : []; }
    return [];
  }

  rand(): number {
    let t = (this.s.rng += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  shuffle<T>(a: T[]) {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  }
  newIid() { return this.s.nextId++; }

  async choose(p: PlayerId, c: Choice): Promise<any> {
    if (this.s.winner !== null) throw new GameOver();
    this.emit();
    return this.agents[p].choose(this, p, c);
  }
  /** Called by the UI to answer the pending human prompt. */
  answer(v: any) { const pr = this.prompt; if (pr) { this.prompt = null; pr.resolve(v); } }

  /** Wraps a top-level action: serialises it, swallows GameOver and refreshes the UI. */
  async run(fn: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.emit();
    try { await fn(); } catch (e) { if (!(e instanceof GameOver)) throw e; } finally { this.busy = false; this.emit(); }
  }

  // ---------- lookups ----------
  def(x: Inst | string): CardDef { return getCard(typeof x === 'string' ? x : x.cardId); }
  top(u: Unit): Inst { return u.stack[u.stack.length - 1]; }
  topDef(u: Unit): CardDef { return this.def(this.top(u)); }
  pl(p: PlayerId) { return this.s.players[p]; }
  hand(p: PlayerId) { return this.s.players[p].hand; }
  unit(uid: number) { return this.s.units.find((u) => u.uid === uid); }
  alive(u: Unit | undefined | null): u is Unit { return !!u && this.s.units.includes(u); }
  unitAt(x: Pos) { return this.s.units.find((u) => samePos(u.pos, x)); }
  unitsOf(p: PlayerId) { return this.s.units.filter((u) => u.owner === p); }
  findInst(iid: number): Inst | undefined {
    for (const pl of this.s.players) for (const z of [pl.hand, pl.spells, pl.deck, pl.purgatory, pl.souls, pl.banished]) {
      const i = z.find((x) => x.iid === iid); if (i) return i;
    }
    return undefined;
  }
  /** "Your" for the human player, "Bot's" otherwise. */
  poss(p: PlayerId) { const n = this.pl(p).name; return n === 'You' ? 'Your' : `${n}'s`; }
  unitName(u: Unit, viewer?: PlayerId) {
    if (u.faceDown && viewer !== undefined && viewer !== u.owner) return 'a face-down husk';
    return this.topDef(u).name;
  }

  active(u: Unit) { return !u.faceDown && !(this.s.battle?.silenced.includes(u.uid)); }
  activeUnits() { return this.s.units.filter((u) => this.active(u)); }

  hasKw(u: Unit, k: Keyword): boolean {
    if (!this.active(u)) return false;
    const d = this.topDef(u);
    let has = !!d.kw?.[k];
    if (k === 'rush' && !has) has = this.activeUnits().some((src) => src.uid !== u.uid && !!this.topDef(src).grantsRush?.(this, src, u));
    if ((k === 'rush' || k === 'stealth') && has && this.laneStripped(u)) return false;
    return has;
  }
  laneStripped(u: Unit) {
    return this.activeUnits().some((src) => src.uid !== u.uid && this.topDef(src).stripsLane && src.pos.c === u.pos.c);
  }

  /** Goblin Lord always rises to the top of its Horde. */
  hordeOrder(stack: Inst[]) { return [...stack.filter((i) => !this.def(i).hordeTop), ...stack.filter((i) => this.def(i).hordeTop)]; }
  hordeCompatible(a: CardDef, b: CardDef) {
    if (!a.kw?.horde || !b.kw?.horde) return false;
    const wa = nameWords(a.name);
    return nameWords(b.name).some((w) => wa.includes(w));
  }

  // ---------- power ----------
  power(u: Unit): number {
    const b = this.s.battle;
    if (b?.locked && u.uid in b.locked) return b.locked[u.uid];
    const d = this.topDef(u);
    // Damage doesn't lower Power; it's tracked separately and heals at the end of each turn.
    let p = (d.power ?? 0) + u.buff + (u.turnBuff ?? 0);
    if (this.active(u)) {
      if (d.kw?.horde && u.stack.length > 1) p += u.stack.length;
      if (d.powerMod) p += d.powerMod(this, u);
      // Home ground: a creature fighting in its own region stands taller.
      if (this.atHome(u)) p += Game.HOME_BONUS;
    }
    for (const src of this.activeUnits()) {
      const a = this.topDef(src).aura; // auras ("your creatures…") include the source itself
      if (a) p += a(this, src, u);
    }
    p -= 2 * u.attachments.filter((a) => a.kind === 'vines').length;
    if (b) p += b.mods[u.uid] ?? 0;
    return p;
  }
  isAttacking(u: Unit) { return this.s.battle?.attacker === u.uid; }
  isDefending(u: Unit) { return this.s.battle?.defender === u.uid; }

  // ---------- souls & costs ----------
  soulValue(i: Inst) { return this.def(i).souls ?? 0; }
  /**
   * A dead husk becomes a Lingering Soul, unless it has no soul to give (0 souls): then it goes straight to Purgatory.
   * While Oubolith is in play, every dying husk goes to its controller's Lingering Souls instead, whoever owned it.
   */
  laySoul(p: PlayerId, i: Inst): 'soul' | 'purgatory' {
    const reaper = this.activeUnits().find((u) => this.topDef(u).reapsSouls);
    if (reaper) {
      this.pl(reaper.owner).souls.push(i);
      if (reaper.owner !== p) this.log(`${this.def(i).name}'s soul is reaped by ${this.topDef(reaper).name}.`);
      return 'soul';
    }
    if (this.soulValue(i) > 0) { this.pl(p).souls.push(i); return 'soul'; }
    this.pl(p).purgatory.push(i);
    return 'purgatory';
  }
  availableSouls(p: PlayerId) {
    const pl = this.pl(p);
    return pl.tempSouls + pl.souls.reduce((a, i) => a + this.soulValue(i), 0);
  }
  spellCost(p: PlayerId, d: CardDef) {
    const djinn = this.activeUnits().filter((u) => u.owner === p).reduce((a, u) => a + (this.topDef(u).spellDiscount ?? 0), 0);
    const fae = this.activeUnits().filter((u) => u.owner === p).reduce((a, u) => a + (this.topDef(u).spellCostMod?.(this, u, d) ?? 0), 0);
    return Math.max(0, (d.cost ?? 0) - djinn - fae - this.pl(p).spellDiscount);
  }
  pay(p: PlayerId, amount: number) {
    const pl = this.pl(p);
    const fromTemp = Math.min(pl.tempSouls, amount);
    pl.tempSouls -= fromTemp;
    let need = amount - fromTemp;
    if (need <= 0) return;
    // Spend the set of soul cards that overpays the least.
    const items = pl.souls.filter((i) => this.soulValue(i) > 0);
    let best: Inst[] | null = null;
    let bestSum = Infinity;
    if (items.length <= 14) {
      for (let m = 1; m < 1 << items.length; m++) {
        let sum = 0; const pick: Inst[] = [];
        for (let k = 0; k < items.length; k++) if (m & (1 << k)) { sum += this.soulValue(items[k]); pick.push(items[k]); }
        if (sum >= need && (sum < bestSum || (sum === bestSum && best && pick.length < best.length))) { best = pick; bestSum = sum; }
      }
    } else {
      best = []; let sum = 0;
      for (const i of [...items].sort((a, b) => this.soulValue(b) - this.soulValue(a))) { if (sum >= need) break; best.push(i); sum += this.soulValue(i); }
    }
    for (const i of best ?? []) { this.removeFrom(pl.souls, i); pl.purgatory.push(i); }
  }

  removeFrom(zone: Inst[], i: Inst) { const k = zone.indexOf(i); if (k >= 0) zone.splice(k, 1); }

  // ---------- cards & zones ----------
  drawOne(p: PlayerId): boolean {
    const pl = this.pl(p);
    // Empty deck: shuffle Purgatory into a new deck, then draw. Nothing to draw if Purgatory is empty too.
    if (!pl.deck.length && (this.s.recycle?.[p] ?? RECYCLE_PURGATORY)) this.reshuffle(p);
    if (!pl.deck.length) return false;
    const i = pl.deck.pop()!;
    if (this.def(i).condemnOnDraw) {
      // Azhog: Condemned the moment it's drawn; it can only be brought back from Purgatory.
      pl.purgatory.push(i);
      this.log(`${pl.name} draw${p === 0 ? '' : 's'} ${this.def(i).name}, and it is Condemned.`);
      this.flash(this.def(i).name, 'Condemned when drawn');
      return true;
    }
    pl.hand.push(i);
    return true;
  }
  /** Shuffle Purgatory into the deck. Drowned (face-down) cards stay behind and turn face-up. */
  reshuffle(p: PlayerId) {
    const pl = this.pl(p);
    const up = pl.purgatory.filter((i) => !i.faceDown);
    const drowned = pl.purgatory.filter((i) => i.faceDown);
    if (!up.length && !drowned.length) return;
    pl.deck.push(...up);
    pl.purgatory = drowned.map((i) => ({ ...i, faceDown: false }));
    this.shuffle(pl.deck);
    if (up.length) this.log(`${pl.name} shuffle${p === 0 ? '' : 's'} Purgatory into a new deck.`);
  }
  async draw(p: PlayerId, n: number) {
    let k = 0;
    for (let i = 0; i < n; i++) if (this.drawOne(p)) k++;
    if (k) this.log(`${this.pl(p).name} draw${p === 0 ? '' : 's'} ${k} card${k > 1 ? 's' : ''}.`);
  }

  /** Bind: add a random constructed-legal card matching `filter` to p's Purgatory. */
  /** Return a face-up card matching `filter` from p's Purgatory to their hand (p chooses). Returns it, if any. */
  async reclaim(p: PlayerId, filter: (d: CardDef) => boolean, source: string): Promise<Inst | null> {
    const opts = this.pl(p).purgatory.filter((i) => !i.faceDown && filter(this.def(i)));
    if (!opts.length) return null;
    const ids: number[] = await this.choose(p, { kind: 'cards', text: `${source}: return a card from Purgatory to your hand`, options: opts, min: 1, max: 1, intent: 'best' });
    const i = opts.find((x) => x.iid === ids[0]) ?? opts[0];
    this.removeFrom(this.pl(p).purgatory, i);
    this.hand(p).push(i);
    this.flash(source, `Returns ${this.def(i).name} to hand`);
    this.log(`${source}: ${this.pl(p).name} return${p === 0 ? '' : 's'} ${this.def(i).name} from Purgatory to hand.`);
    return i;
  }

  /** Pick cards from p's hand; `chooser` makes the choice (defaults to p). */
  async pickFromHand(p: PlayerId, n: number, text: string, intent: 'discard' | 'best', filter?: (i: Inst) => boolean, min = n, chooser: PlayerId = p): Promise<Inst[]> {
    const opts = this.hand(p).filter((i) => !filter || filter(i));
    if (!opts.length) return [];
    const max = Math.min(n, opts.length);
    const ids: number[] = await this.choose(chooser, { kind: 'cards', text, options: opts, min: Math.min(min, max), max, intent });
    return opts.filter((i) => ids.includes(i.iid));
  }
  async condemnFromHand(chooser: PlayerId, owner: PlayerId, n: number) {
    const mine = chooser === owner;
    const picks = await this.pickFromHand(owner, n, mine ? `Condemn ${n} card${n > 1 ? 's' : ''} from your hand` : `${this.poss(owner)} hand — choose a card for them to Condemn`, mine ? 'discard' : 'best', undefined, n, chooser);
    for (const i of picks) { this.removeFrom(this.hand(owner), i); this.pl(owner).purgatory.push(i); this.log(`${this.pl(owner).name} Condemn${owner === 0 ? '' : 's'} ${this.def(i).name}.`); }
  }
  async drownFromHand(p: PlayerId, n: number) {
    const picks = await this.pickFromHand(p, n, `Drown ${n} card${n > 1 ? 's' : ''} from your hand`, 'discard');
    for (const i of picks) { this.removeFrom(this.hand(p), i); this.pl(p).purgatory.unshift({ ...i, faceDown: true }); this.log(`${this.pl(p).name} Drown${p === 0 ? '' : 's'} ${this.def(i).name} from hand.`); }
  }
  async banishFromHand(p: PlayerId, n: number) {
    const picks = await this.pickFromHand(p, n, `Banish ${n} card from your hand`, 'discard');
    for (const i of picks) { this.removeFrom(this.hand(p), i); this.pl(p).banished.push(i); this.log(`${this.pl(p).name} Banish${p === 0 ? '' : 'es'} ${this.def(i).name}.`); }
  }

  // ---------- board helpers ----------
  emptyBackRow(p: PlayerId): Pos[] {
    const r = backRow(p); const out: Pos[] = [];
    for (let c = 0; c < 3; c++) if (!this.unitAt({ r, c })) out.push({ r, c });
    return out;
  }
  summonSpaces(p: PlayerId, i: Inst): Pos[] {
    const d = this.def(i);
    if (d.type !== 'creature') return [];
    if (d.summonReq) {
      if (!d.summonReq.can(this, p, i)) return [];
      if (d.summonReq.spaces) return d.summonReq.spaces(this, p);
    }
    const out = this.emptyBackRow(p);
    for (const u of this.unitsOf(p)) {
      if ((u.pos.r === backRow(p) || d.hordeAnywhere) && this.active(u) && this.hordeCompatible(d, this.topDef(u))) out.push({ ...u.pos });
    }
    return out;
  }
  adjacentUnits(x: Pos, diagonal = false) {
    const dirs = diagonal ? [...ORTH, ...DIAG] : ORTH;
    return dirs.map(([dr, dc]) => this.unitAt({ r: x.r + dr, c: x.c + dc })).filter((u): u is Unit => !!u);
  }

  // ---------- movement ----------
  /** Whether u is physically able to move at all (status effects, blockers). */
  canMoveUnit(u: Unit): boolean {
    const d = this.topDef(u);
    if (this.active(u) && d.cantMove) return false;
    if (u.attachments.length) return false; // Freeze / Choking Vines
    if (u.noMoveTurn === this.s.turn) return false;
    for (const src of this.activeUnits()) {
      if (src.uid === u.uid) continue;
      const b = this.topDef(src).blocksMove;
      if (b && b(this, src, u)) return false;
    }
    return true;
  }
  /** Can be chosen in the Move phase (Gargoyle / Goliath can't). */
  canCommand(u: Unit) {
    return !(this.active(u) && this.topDef(u).cantCommand);
  }
  /** Allure: opponents cannot end a creature's movement further from this creature than it began. */
  allureOk(u: Unit, from: Pos, to: Pos) {
    return this.activeUnits().every((a) => a.owner === u.owner || !this.hasKw(a, 'allure') || dist(to, a.pos) <= dist(from, a.pos));
  }
  moveOptions(u: Unit, opts: { diagonalOnly?: boolean } = {}): Pos[] {
    if (!this.canMoveUnit(u)) return [];
    const d = this.topDef(u);
    const f = fwd(u.owner);
    const nimble = this.hasKw(u, 'nimble');
    let dirs: number[][] = opts.diagonalOnly ? DIAG : [...ORTH];
    if (!opts.diagonalOnly && (nimble || (this.active(u) && d.diagonalCommand))) dirs = [...dirs, ...DIAG];
    const cands: Pos[] = dirs.map(([dr, dc]) => ({ r: u.pos.r + dr, c: u.pos.c + dc }));
    if (!opts.diagonalOnly && this.hasKw(u, 'rush')) {
      // Rush may pass through friendly creatures, but an enemy in the way blocks it.
      const mid = this.unitAt({ r: u.pos.r + f, c: u.pos.c });
      if (!mid || mid.owner === u.owner) cands.push({ r: u.pos.r + 2 * f, c: u.pos.c });
    }
    const out: Pos[] = [];
    for (const x of cands) {
      if (x.c < 0 || x.c > 2) continue;
      if (!inBoard(x) && x.r !== scoreRow(u.owner)) continue;
      if (this.active(u) && d.backRowOnly && x.r !== backRow(u.owner)) continue;
      if (this.active(u) && d.noAttack) { const t = this.unitAt(x); if (t && t.owner !== u.owner) continue; }
      if (!this.allureOk(u, u.pos, x)) continue;
      out.push(x);
    }
    return out;
  }

  async score(u: Unit) {
    const pl = this.pl(u.owner);
    pl.points++;
    this.s.lastProgressTurn = this.s.turn;
    this.log(`⚑ ${this.unitName(u)} breaks into the Kill Zone! ${pl.name} ${u.owner === 0 ? 'have' : 'has'} ${pl.points}/${WIN_POINTS}.`);
    this.pushFx({ kind: 'breach', p: u.owner, cardId: this.topDef(u).id, col: u.pos.c });
    this.removeUnit(u, pl.purgatory); // the scoring creature (whole Horde) goes to its owner's Purgatory
    this.checkWin();
  }

  /** Move u onto dest, resolving swaps, Horde stacking, Kill Zone and battles. */
  async performMove(u: Unit, dest: Pos) {
    const origin = { ...u.pos };
    if (!inBoard(dest)) { await this.score(u); return; }
    const occ = this.unitAt(dest);
    if (!occ) { u.pos = { ...dest }; return; }
    if (occ.owner === u.owner) {
      if (this.active(u) && this.active(occ) && this.hordeCompatible(this.topDef(u), this.topDef(occ))) {
        u.stack = this.hordeOrder([...occ.stack, ...u.stack]);
        u.attachments.push(...occ.attachments);
        this.s.units = this.s.units.filter((x) => x !== occ);
        u.pos = { ...dest };
        this.log(`${this.topDef(u).name} joins a Horde of ${u.stack.length}.`);
      } else {
        occ.pos = origin; u.pos = { ...dest };
      }
      return;
    }
    await this.battle(u, occ, origin);
  }

  /** A movement chosen by a player (Move phase or Swiftness). */
  async doMove(u: Unit, dest: Pos, command: boolean) {
    const d = this.topDef(u);
    const origin = { ...u.pos };
    const delta = { r: dest.r - origin.r, c: dest.c - origin.c };
    this.log(`${this.pl(u.owner).name} move${u.owner === 0 ? '' : 's'} ${this.unitName(u, other(u.owner))}.`);
    // Waterhorse / Undead Horseman bring adjacent allies along.
    let passengers: Unit[] = [];
    if (command && this.active(u) && d.passengers && Math.abs(delta.r) + Math.abs(delta.c) === 1) {
      const cands = this.adjacentUnits(origin).filter((x) => x.owner === u.owner && this.canMoveUnit(x)
        && (d.passengers === 'allAdjacent' || this.topDef(x).name.includes('Undead')));
      if (cands.length) {
        if (d.passengers === 'allAdjacent') {
          if (await this.choose(u.owner, { kind: 'yesno', text: `${d.name}: move adjacent husks along with it?` })) passengers = cands;
        } else {
          const pick = await this.choose(u.owner, { kind: 'unit', text: `${d.name}: choose an adjacent Undead to move with it`, options: cands.map((x) => x.uid), optional: true, intent: 'own' });
          const x = pick != null ? this.unit(pick) : undefined;
          if (x) passengers = [x];
        }
      }
    }
    if (passengers.length) this.flash(d.name, `Carries ${passengers.length} all${passengers.length > 1 ? 'ies' : 'y'} along`);
    if (!passengers.length) await this.performMove(u, dest);
    else {
      // The group moves together, front first, so a husk ahead clears the way for the one behind it: each steps the
      // same way into an empty space or an enemy (a battle), never trading places with an ally.
      const ahead = (x: Unit) => x.pos.r * delta.r + x.pos.c * delta.c;
      const group = [u, ...passengers].sort((a, b) => ahead(b) - ahead(a) || (a === u ? -1 : b === u ? 1 : 0));
      for (const x of group) {
        if (!this.alive(x)) continue;
        if (x === u) { await this.performMove(u, dest); continue; }
        const to = { r: x.pos.r + delta.r, c: x.pos.c + delta.c };
        const occ = this.unitAt(to);
        if (occ && occ.owner === x.owner) continue; // an ally that didn't (or couldn't) move out of the way
        if (!this.moveOptions(x).some((m) => samePos(m, to))) continue; // Allure, a Giant Spider, a frozen husk…
        await this.performMove(x, to);
      }
    }
    // Roc: a second diagonal step.
    if (command && this.alive(u) && samePos(u.pos, dest) && d.diagonalCommand && this.active(u) && delta.r !== 0 && delta.c !== 0) {
      const opts = this.moveOptions(u, { diagonalOnly: true });
      if (opts.length) {
        await this.beat();
        const x = await this.choose(u.owner, { kind: 'space', text: `${d.name}: move diagonally again?`, options: opts, optional: true, intent: 'forward' });
        if (x) { this.flash(d.name, 'Second diagonal move'); await this.performMove(u, x); }
      }
    }
  }

  // ---------- summoning ----------
  async summonCard(p: PlayerId, inst: Inst, pos: Pos, faceDown = false): Promise<Unit> {
    const existing = this.unitAt(pos);
    let u: Unit;
    if (existing && existing.owner === p) {
      // The new card goes on top while its own summon effects resolve (a Goblin Mage under a Goblin Lord still casts);
      // a Goblin Lord takes the top again once they have.
      existing.stack.push(inst);
      u = existing;
      this.log(`${this.pl(p).name} summon${p === 0 ? '' : 's'} ${this.def(inst).name} onto a Horde (${u.stack.length}).`);
    } else {
      u = { uid: this.newIid(), owner: p, pos: { ...pos }, stack: [inst], damage: 0, buff: 0, faceDown, summonedFaceDown: faceDown, attachments: [] };
      this.s.units.push(u);
      this.log(`${this.pl(p).name} summon${p === 0 ? '' : 's'} ${faceDown ? 'a face-down husk' : this.def(inst).name}.`);
    }
    await this.beat();
    if (!faceDown) await this.onSummoned(u);
    if (u.stack.length > 1) u.stack = this.hordeOrder(u.stack);
    await this.checkStatics();
    return u;
  }
  private async onSummoned(u: Unit) {
    const d = this.topDef(u);
    if (d.kw?.cannibalize) await this.cannibalize(u);
    if (!this.alive(u)) return;
    if (d.onSummon) await d.onSummon(this, u);
    for (const src of this.activeUnits()) {
      if (src.owner === u.owner && this.alive(u)) await this.topDef(src).onAllySummon?.(this, src, u);
    }
  }
  async cannibalize(u: Unit) {
    const p = u.owner;
    const opts = this.hand(p).filter((i) => this.def(i).type === 'creature');
    if (!opts.length) {
      this.log(`${this.topDef(u).name} has nothing to Cannibalize and dies.`);
      await this.kill(u);
      return;
    }
    const [i] = await this.pickFromHand(p, 1, `${this.topDef(u).name} — Cannibalize: kill a husk in your hand`, 'discard', (x) => this.def(x).type === 'creature');
    if (!i) return;
    this.removeFrom(this.hand(p), i);
    const to = this.laySoul(p, i);
    this.log(`${this.pl(p).name} Cannibalize${p === 0 ? '' : 's'} ${this.def(i).name} (${to === 'soul' ? 'now a Lingering Soul' : 'no soul to linger: into Purgatory'}).`);
    for (const src of this.activeUnits()) if (src.owner === p) await this.topDef(src).onAllyCannibalize?.(this, src);
  }
  /**
   * Krusc / Levianeoth: carry out a card's extra summoning price, then say where it goes: `pos` if still open,
   * otherwise any empty back-row space, or null if paying the price left nowhere to put it.
   */
  async paySummon(p: PlayerId, inst: Inst, pos: Pos): Promise<Pos | null> {
    const d = this.def(inst);
    if (!d.summonReq) return pos;
    await d.summonReq.pay(this, p, inst);
    const open = (x: Pos) => { const o = this.unitAt(x); return !o || (o.owner === p && this.active(o) && this.hordeCompatible(d, this.topDef(o))); };
    if (open(pos)) return pos;
    return this.emptyBackRow(p)[0] ?? null;
  }
  /** Summon a specific card from some zone onto a back-row space chosen by p. */
  async effectSummon(p: PlayerId, inst: Inst, zone: Inst[] | null, faceDown = false): Promise<Unit | null> {
    const spaces = this.summonSpaces(p, inst);
    if (!spaces.length) return null;
    const pos: Pos = spaces.length === 1 ? spaces[0]
      : await this.choose(p, { kind: 'space', text: `Choose where to summon ${this.def(inst).name}`, options: spaces, intent: 'forward' });
    if (!pos) return null;
    if (zone) this.removeFrom(zone, inst);
    const at = await this.paySummon(p, inst, pos);
    if (!at) { if (zone) zone.push(inst); this.log(`${this.def(inst).name} has no room to be summoned.`); return null; }
    return this.summonCard(p, { iid: inst.iid, cardId: inst.cardId }, at, faceDown);
  }

  /** Murk Warg / Interrupted Hybernation: a creature from hand takes this unit's place (old cards return to hand). */
  async swapIntoUnit(u: Unit, inst: Inst) {
    const p = u.owner;
    this.removeFrom(this.hand(p), inst);
    for (const i of u.stack) this.hand(p).push(i);
    u.stack = [inst]; u.damage = 0; u.buff = 0; u.faceDown = false; u.summonedFaceDown = false;
    this.log(`${this.def(inst).name} takes its place.`);
    await this.onSummoned(u);
  }
  /** Remove just the top card of a unit (the rest of a Horde stays). */
  takeTopCard(u: Unit): Inst {
    const i = u.stack.pop()!;
    if (!u.stack.length) { this.s.units = this.s.units.filter((x) => x !== u); this.dropAttachments(u); }
    else { u.damage = 0; u.buff = 0; }
    return i;
  }

  async reveal(u: Unit) {
    const wasSummon = this.flipUp(u);
    if (wasSummon === null) return;
    await this.beat();
    await this.revealEffects(u, wasSummon);
  }
  /** Turn a face-down husk face up; null if it wasn't face down (or is gone), else whether it was summoned face down. */
  private flipUp(u: Unit): boolean | null {
    if (!u.faceDown || !this.alive(u)) return null;
    u.faceDown = false;
    const wasSummon = u.summonedFaceDown;
    u.summonedFaceDown = false;
    if (this.s.battle && (this.s.battle.attacker === u.uid || this.s.battle.defender === u.uid)) this.s.battle.revealed.push(u.uid);
    this.log(`${this.topDef(u).name} is revealed!`);
    return wasSummon;
  }
  /** What revealing sets off: the summon it was hiding, Ambush, and allies that care. */
  private async revealEffects(u: Unit, wasSummon: boolean) {
    if (!this.alive(u)) return;
    if (wasSummon) await this.onSummoned(u);
    if (!this.alive(u)) return;
    await this.topDef(u).onAmbush?.(this, u);
    for (const src of this.activeUnits()) if (src.owner === u.owner && this.alive(u)) await this.topDef(src).onAllyReveal?.(this, src, u);
  }

  // ---------- damage & death ----------
  async damage(u: Unit, n: number) {
    if (!this.alive(u) || n <= 0) return;
    await this.reveal(u);
    if (!this.alive(u)) return;
    u.damage += n;
    this.log(`${this.topDef(u).name} suffers ${n} damage.`);
    this.pushFx({ kind: 'damage', uid: u.uid, amount: n });
    if (u.damage >= this.power(u)) await this.kill(u);
  }

  removeUnit(u: Unit, dest: Inst[]) {
    this.s.units = this.s.units.filter((x) => x !== u);
    for (const i of u.stack) dest.push(i);
    this.dropAttachments(u);
  }
  dropAttachments(u: Unit) {
    for (const a of u.attachments) this.pl(a.owner).purgatory.push({ iid: a.iid, cardId: a.cardId });
    u.attachments = [];
  }
  attach(uid: number, inst: Inst, owner: PlayerId, kind: Attachment['kind'], expiresTurn?: number) {
    const u = this.unit(uid);
    if (!u) { this.pl(owner).purgatory.push(inst); return; }
    u.attachments.push({ iid: inst.iid, cardId: inst.cardId, owner, kind, expiresTurn });
  }

  /** Cards dying at the same moment (both sides of a tied battle), which can't trigger each other's Bloodlust. */
  private dyingTogether: Set<number> | null = null;
  /** Kill a unit. In battle the whole Horde dies; otherwise only the top card. */
  async kill(u: Unit, opts: { battle?: boolean; drown?: boolean } = {}) {
    if (!this.alive(u)) return;
    const p = u.owner;
    const pl = this.pl(p);
    const topInst = this.top(u);
    const d = this.def(topInst);
    const wasActive = this.active(u);
    const pos = { ...u.pos };
    const b = this.s.battle;
    const dying = opts.battle ? [...u.stack].reverse() : [topInst];

    // The dying cards leave the board first, so their space is free for anything that rises again.
    if (dying.length === u.stack.length) { this.s.units = this.s.units.filter((x) => x !== u); this.dropAttachments(u); }
    else { u.stack.pop(); u.damage = 0; u.buff = 0; }

    // Replacement effects, card by card: Resummon (battle spell) covers every card of the dying creature, and each card
    // with its own revive (Undead Skeleton, Zombie) may rise, even from inside a Horde. A risen card is summoned
    // normally, so it can join a Horde in the back row, including one formed by cards that rose a moment earlier.
    // In a battle the card only rises once the battle is over and the winner has moved in (riseQueued), so a
    // revived card never takes the space the winner is moving into.
    const resummon = !!(opts.battle && b && b.resummon[p]);
    const risen: Inst[] = [];
    if (!opts.drown && !u.faceDown) {
      for (const i of dying) {
        const di = this.def(i);
        if (!(resummon || di.revive) || !this.summonSpaces(p, i).length) continue;
        if (!await this.choose(p, { kind: 'yesno', text: `${di.name} would die. Summon it instead?` })) continue;
        const source = resummon ? 'Resummon' : di.name;
        if (b && opts.battle) {
          this.riseQueue.push({ p, inst: i, source });
          risen.push(i);
          this.log(`${di.name} will rise again when the battle is over.`);
          continue;
        }
        this.log(`${di.name} rises again!`);
        this.flash(source, 'Rises again instead of dying');
        if (await this.effectSummon(p, i, null)) risen.push(i);
      }
      if (resummon && risen.length) b!.resummon[p] = false;
    }
    const dead = dying.filter((i) => !risen.includes(i));
    if (!dead.length) return;

    const soulless: Inst[] = [];
    for (const i of dead) {
      if (opts.drown) pl.purgatory.unshift({ ...i, faceDown: true });
      else if (this.laySoul(p, i) === 'purgatory') soulless.push(i);
    }
    this.s.deathsThisTurn += dead.length;
    this.s.lastProgressTurn = this.s.turn;
    const many = dead.length > 1;
    this.log(`☠ ${this.poss(p)} ${dead.map((i) => this.def(i).name).join(', ')} ${opts.drown ? (many ? 'are Drowned' : 'is Drowned') : (many ? 'die' : 'dies')}${opts.drown ? '' : soulless.length === dead.length ? ', with no soul to linger: into Purgatory' : soulless.length ? ` (${soulless.map((i) => this.def(i).name).join(', ')}, with no soul, into Purgatory; the rest linger)` : ` and become${many ? '' : 's a'} Lingering Soul${many ? 's' : ''}`}.`);
    // Shatter (or sink, if Drowned) on the board where it died. Battle deaths shatter on the battle stage
    // instead; doing both would show the shatter twice.
    if (!opts.battle) this.pushFx({ kind: 'death', uid: u.uid, cardId: d.id, pos, drowned: !!opts.drown });
    await this.beat(opts.battle ? 1 : 3);
    if (opts.drown) for (const src of this.activeUnits()) await this.topDef(src).onAnyDrown?.(this, src);

    if (wasActive && d.onDeath && !risen.includes(topInst)) await d.onDeath(this, p, topInst);
    // Bloodlust on the other side.
    const o = other(p);
    // Who died, for Bloodlust risings: named, so a Deathlord rising never looks like it came back on its own.
    const fallen = dead.map((i) => this.def(i).name).join(', ');
    for (const src of this.activeUnits()) if (src.owner === o) await this.topDef(src).onBloodlust?.(this, src);
    for (const i of [...this.pl(o).purgatory]) {
      // Bloodlust answers other husks' deaths: never the card's own (a Deathlord that died in the same battle).
      if (!i.faceDown && this.def(i).purgatoryBloodlust && !this.dyingTogether?.has(i.iid) && this.pl(o).purgatory.includes(i) && this.summonSpaces(o, i).length) {
        if (await this.choose(o, { kind: 'yesno', text: `Bloodlust (${this.poss(p)} ${fallen} died): summon ${this.def(i).name} from your Purgatory?` })) {
          this.log(`Bloodlust: ${this.poss(p)} ${fallen} died, so ${this.def(i).name} rises from Purgatory.`);
          this.flash(this.def(i).name, `Bloodlust — ${fallen} died: rises from Purgatory`);
          await this.effectSummon(o, i, this.pl(o).purgatory);
        }
      }
    }
    for (const src of this.activeUnits()) if (src.owner === p && src !== u) await this.topDef(src).onFriendlyDeath?.(this, src);
    // Vampire Spawn: Bloodlust from its owner's hand.
    for (const i of [...this.hand(o)]) {
      if (this.def(i).handOnBloodlust && this.hand(o).includes(i) && this.summonSpaces(o, i).length) {
        if (await this.choose(o, { kind: 'yesno', text: `Bloodlust: summon ${this.def(i).name} from your hand?` })) {
          this.flash(this.def(i).name, 'Bloodlust — summoned from hand');
          await this.effectSummon(o, i, this.hand(o));
        }
      }
    }
    this.checkWin();
  }

  /** Cards that chose to rise again during a battle, waiting for the battle (and the winner's move) to finish. */
  private riseQueue: { p: PlayerId; inst: Inst; source: string }[] = [];
  /** Summon the cards waiting to rise. One with no room left dies after all and becomes a Lingering Soul. */
  async riseQueued() {
    while (this.riseQueue.length) {
      const { p, inst, source } = this.riseQueue.shift()!;
      const d = this.def(inst);
      if (this.summonSpaces(p, inst).length) {
        this.log(`${d.name} rises again!`);
        this.flash(source, `${d.name} rises again instead of dying`);
        await this.beat(2);
        if (await this.effectSummon(p, inst, null)) continue;
      }
      const to = this.laySoul(p, inst);
      this.s.deathsThisTurn++;
      this.log(`☠ ${d.name} has no room to rise and ${to === 'soul' ? 'becomes a Lingering Soul' : 'passes into Purgatory (no soul to linger)'}.`);
      this.flash(d.name, 'No room to rise: it dies');
      await this.beat(2);
    }
  }

  async drownUnit(u: Unit) { return this.kill(u, { drown: true }); }

  /** "Kill one of your creatures" — mandatory if you have any. */
  async sacrifice(p: PlayerId, source: string): Promise<boolean> {
    const own = this.unitsOf(p);
    if (!own.length) return false;
    const uid = await this.choose(p, { kind: 'unit', text: `${source}: kill one of your husks`, options: own.map((u) => u.uid), intent: 'sacrifice' });
    const u = this.unit(uid) ?? own[0];
    await this.kill(u);
    return true;
  }

  // ---------- battle ----------
  combatant(p: PlayerId): Unit | undefined {
    const b = this.s.battle; if (!b) return undefined;
    const a = this.unit(b.attacker), d = this.unit(b.defender);
    return a?.owner === p ? a : d?.owner === p ? d : undefined;
  }
  enemyCombatant(p: PlayerId) { return this.combatant(other(p)); }
  battleMod(p: PlayerId, n: number, label?: string) {
    const u = this.combatant(p);
    if (u) this.addBattleMod(u.uid, n, label);
  }
  /** Rebuke / Arctic Wind */
  endBattle() {
    const b = this.s.battle; if (!b) return;
    b.ended = true;
    this.log('The battle ends — the attacker is driven back.');
  }

  async battle(att: Unit, def: Unit, from: Pos) {
    const b: BattleState = {
      attacker: att.uid, defender: def.uid, from: { ...from }, at: { ...def.pos }, mods: {}, locked: null,
      silenced: [], revealed: [], ended: false, resummon: [false, false], drownIfKilled: [],
    };
    const outer = this.s.battle;
    const bid = ++this.battleSeq;
    this.s.battle = b;
    this.log(`⚔ Battle! ${this.unitName(att)} attacks ${this.unitName(def)}.`);
    await this.beat();
    try {
      // Both husks are revealed at once, before either one's Ambush: one side's reveal can't stop the other's.
      const flipped = [att, def].map((u) => [u, this.flipUp(u)] as const);
      if (flipped.some(([, w]) => w !== null)) await this.beat();
      for (const [u, wasSummon] of flipped) if (wasSummon !== null) await this.revealEffects(u, wasSummon);
      // Open the battle stage: both cards blown up with their current Power.
      const start = { att: this.battleSide(b.attacker), def: this.battleSide(b.defender) };
      if (start.att && start.def) this.pushFx({ kind: 'battle', bid, stage: 'start', att: start.att, def: start.def });
      await this.beat(2);
      // Show conditional battle bonuses (e.g. Giant Crab +4 when defending, Shadow Boar +3 when attacking).
      for (const uid of [b.attacker, b.defender]) {
        const u = this.unit(uid);
        if (!u) continue;
        this.s.battle = null; const outside = this.power(u); this.s.battle = b;
        const delta = this.power(u) - outside;
        if (delta) { this.pushFx({ kind: 'power', uid, delta, label: uid === b.attacker ? 'attacking' : 'defending' }); await this.beat(2); }
      }
      // Battle triggers all go off as the battle starts, attacker's first. One that Silences, damages or kills the
      // other husk (Lost Magic casting Silence, Acid Breath) can't stop the other's trigger: it has already gone off.
      const triggers = [b.attacker, b.defender].map((uid) => this.unit(uid)).filter((u): u is Unit => !!u && this.active(u))
        .map((u) => [u, this.topDef(u)] as const).filter(([, d]) => d.onBattle);
      for (const [u, d] of triggers) await d.onBattle!(this, u);
      // Battle spell windows: attacker first, then defender.
      for (const p of [att.owner, def.owner] as PlayerId[]) {
        if (b.ended || !this.unit(b.attacker) || !this.unit(b.defender)) break;
        const opts = this.castable(p, true);
        if (!opts.length) continue;
        const iid = await this.choose(p, { kind: 'battleSpell', text: `Battle! ${this.unitName(this.unit(b.attacker)!, p)} (${this.power(this.unit(b.attacker)!)}) vs ${this.unitName(this.unit(b.defender)!, p)} (${this.power(this.unit(b.defender)!)}). Cast a battle spell?`, options: opts });
        if (iid != null) {
          await this.castSpell(p, iid, {});
          await this.beat(4); // let the modified Power sit on the battle stage before the next step
        }
      }
      await this.resolveBattle({ ...start, bid });
    } finally {
      this.s.battle = outer;
    }
    // Only now, with the winner moved in, do revived cards take their places.
    await this.riseQueued();
    this.checkWin();
  }

  private battleSnapshot(b: BattleState) {
    const dmg: Record<number, number> = {};
    for (const uid of [b.attacker, b.defender]) { const u = this.unit(uid); if (u) dmg[uid] = u.damage; }
    return { mods: { ...b.mods }, damage: dmg, silenced: [...b.silenced], drown: [...b.drownIfKilled], locked: b.locked, resummon: [...b.resummon] as [boolean, boolean] };
  }
  private battleDiff(b: BattleState, s: ReturnType<Game['battleSnapshot']>): BattleSpellEffect {
    const mods: Record<number, number> = {}, damage: Record<number, number> = {};
    for (const k of new Set([...Object.keys(b.mods), ...Object.keys(s.mods)])) { const n = (b.mods[+k] ?? 0) - (s.mods[+k] ?? 0); if (n) mods[+k] = n; }
    for (const [k, was] of Object.entries(s.damage)) { const u = this.unit(+k); if (u && u.damage !== was) damage[+k] = u.damage - was; }
    const added = (now: number[], was: number[]) => { const left = [...was]; return now.filter((x) => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false; }); };
    return {
      mods, damage, silenced: added(b.silenced, s.silenced), drown: added(b.drownIfKilled, s.drown),
      locked: b.locked !== s.locked ? { before: s.locked } : undefined,
      resummon: b.resummon[0] !== s.resummon[0] || b.resummon[1] !== s.resummon[1] ? s.resummon : undefined,
    };
  }
  /** Null Magic: take back what every spell cast so far did to this battle, and let no more be cast in it. */
  nullBattleSpells() {
    const b = this.s.battle; if (!b) return;
    b.nulled = true;
    const undone = (b.spellEffects ?? []).reverse();
    b.spellEffects = [];
    const drop = (list: number[], gone: number[]) => { for (const x of gone) { const i = list.lastIndexOf(x); if (i >= 0) list.splice(i, 1); } };
    for (const e of undone) {
      for (const [k, n] of Object.entries(e.mods)) {
        b.mods[+k] = (b.mods[+k] ?? 0) - n;
        const u = this.unit(+k); if (u) this.pushFx({ kind: 'power', uid: u.uid, delta: -n, label: 'Null Magic' });
      }
      for (const [k, n] of Object.entries(e.damage)) { const u = this.unit(+k); if (u) u.damage = Math.max(0, u.damage - n); }
      drop(b.silenced, e.silenced);
      drop(b.drownIfKilled, e.drown);
      if (e.locked) b.locked = e.locked.before;
      if (e.resummon) b.resummon = [...e.resummon] as [boolean, boolean];
    }
    this.log(undone.length ? `Null Magic unmakes ${undone.length === 1 ? 'the spell' : `all ${undone.length} spells`} cast in this battle.` : 'Null Magic stills the battle: no more spells can be cast in it.');
  }

  /** Snapshot of a combatant for the battle stage (falls back to an earlier snapshot if it has left play). */
  battleSide(uid: number, fallback?: BattleSide): BattleSide | undefined {
    const u = this.unit(uid);
    if (u) return { uid, cardId: this.topDef(u).id, owner: u.owner, power: this.power(u) };
    return fallback && { ...fallback, uid };
  }

  /** Final step of a battle: compare Power, kill the loser(s), move the attacker in. */
  async resolveBattle(start?: { att?: BattleSide; def?: BattleSide; bid?: number }) {
    const b = this.s.battle!;
    const a = this.unit(b.attacker), d = this.unit(b.defender);
    // Show the outcome on the battle stage (bump & shatter) before anything leaves the board.
    const sa = this.battleSide(b.attacker, start?.att), sd = this.battleSide(b.defender, start?.def);
    // Each side deals its Power as combat damage to the other, on top of any damage already taken this turn (spells):
    // a husk dies once its total damage reaches its Power. With no earlier damage this is "the lower Power dies".
    const pa = a ? this.power(a) : 0, pd = d ? this.power(d) : 0;
    const aDies = !!a && !!d && a.damage + pd >= pa, dDies = !!a && !!d && d.damage + pa >= pd;
    const outcome: BattleOutcome = b.ended ? 'ended' : !a && !d ? 'both' : !d ? 'att' : !a ? 'def'
      : aDies && dDies ? 'both' : dDies ? 'att' : 'def';
    if (sa && sd) {
      this.pushFx({ kind: 'battle', bid: start?.bid ?? ++this.battleSeq, stage: 'resolve', att: sa, def: sd, outcome });
      await this.beat(5);
    }
    if (b.ended || !a || !d) {
      if (a && b.ended) this.log(`${this.topDef(a).name} returns to its space.`);
      if (a && !d && !b.ended) { if (!this.unitAt(b.at)) a.pos = { ...b.at }; }
      await this.afterBattle(a, d, false, false);
      return;
    }
    const hurt = (u: Unit) => (u.damage ? ` with ${u.damage} damage` : '');
    this.log(`${this.topDef(a).name} (${pa}${hurt(a)}) vs ${this.topDef(d).name} (${pd}${hurt(d)}).`);
    const losers = [...(aDies ? [a] : []), ...(dDies ? [d] : [])];
    // The survivor keeps the combat damage it took until the end of the turn, like any other damage.
    for (const [u, n] of [[a, pd], [d, pa]] as [Unit, number][]) {
      if (losers.includes(u) || n <= 0) continue;
      u.damage += n;
      this.log(`${this.topDef(u).name} suffers ${n} combat damage.`);
      this.pushFx({ kind: 'damage', uid: u.uid, amount: n });
    }
    // Both sides of a tie die together: neither one's death is "another husk dying" for the other.
    this.dyingTogether = new Set(losers.flatMap((l) => l.stack.map((i) => i.iid)));
    try {
      for (const l of losers) {
        const winner = l === a ? d : a;
        const drown = b.drownIfKilled.includes(l.uid) || (this.alive(winner) && this.active(winner) && !!this.topDef(winner).drownsVictims);
        await this.kill(l, { battle: true, drown });
      }
    } finally { this.dyingTogether = null; }
    const aliveA = this.alive(a), aliveD = this.alive(d);
    if (aliveA && !aliveD && !this.unitAt(b.at)) a.pos = { ...b.at };
    await this.afterBattle(aliveA ? a : undefined, aliveD ? d : undefined, aliveA && !aliveD, aliveD && !aliveA);
  }

  private async afterBattle(a: Unit | undefined, d: Unit | undefined, aKilled: boolean, dKilled: boolean) {
    // Tempting Siren: drown both creatures after battle.
    const both = [a, d].filter((x): x is Unit => !!x && this.alive(x));
    const siren = both.find((x) => this.active(x) && this.topDef(x).id === 'AlluringSiren');
    if (siren) {
      this.log(`${this.topDef(siren).name} drags both husks beneath the waves.`);
      for (const x of both) if (this.alive(x)) await this.drownUnit(x);
    }
    for (const [x, k] of [[a, aKilled], [d, dKilled]] as [Unit | undefined, boolean][]) {
      if (x && this.alive(x) && this.active(x)) await this.topDef(x).afterBattle?.(this, x, k);
    }
  }

  // ---------- spells ----------
  targetOptions(p: PlayerId, d: CardDef): any[] | null {
    const t = d.target;
    if (!t) return null;
    // The board is shown sideways (each player's back row on their own side), so lanes run across the screen.
    // Seat 1 sees it rotated 180°, so the labels are from p's point of view.
    if (t.kind === 'line') return p === 0
      ? ['Top lane', 'Middle lane', 'Bottom lane', 'Enemy back row', 'Middle row', 'Your back row']
      : ['Bottom lane', 'Middle lane', 'Top lane', 'Your back row', 'Middle row', 'Enemy back row'];
    return this.s.units.filter((u) => !this.hasKw(u, 'nullify') && !(t.conditional && u.faceDown && u.owner !== p) && (!t.filter || t.filter(this, p, u))).map((u) => u.uid);
  }
  /** Spells a player can cast from: their hand plus their Spell Pool. */
  spellSources(p: PlayerId) {
    const out = [...this.hand(p), ...this.pl(p).spells];
    if (this.activeUnits().some((u) => u.owner === p && this.topDef(u).castFromPurgatory)) out.push(...this.purgatorySpells(p));
    return out;
  }
  /** Face-up spells in Purgatory (castable while Mist Fae is in play). */
  purgatorySpells(p: PlayerId) { return this.pl(p).purgatory.filter((i) => !i.faceDown && this.def(i).type === 'spell'); }
  ownSpell(p: PlayerId, iid: number) { return this.spellSources(p).find((x) => x.iid === iid); }

  canCastNow(p: PlayerId, iid: number, inBattle = !!this.s.battle): boolean {
    const i = this.ownSpell(p, iid);
    if (!i) return false;
    const d = this.def(i);
    if (d.type !== 'spell') return false;
    if (inBattle) { if (!d.battle || !this.s.battle || this.s.battle.nulled) return false; }
    else if (d.battle || this.s.battle || this.s.active !== p || this.s.phase !== 'cast') return false;
    if (this.spellCost(p, d) > this.availableSouls(p)) return false;
    const t = this.targetOptions(p, d);
    if (t && !t.length) return false;
    if (d.canCast && !d.canCast(this, p)) return false;
    return true;
  }
  castable(p: PlayerId, inBattle: boolean) {
    return this.spellSources(p).filter((i) => this.canCastNow(p, i.iid, inBattle)).map((i) => i.iid);
  }

  /** Cast a spell from hand or Spell Pool. Returns false if cancelled during targeting. */
  async castSpell(p: PlayerId, iid: number, opts: { target?: any; free?: boolean }): Promise<boolean> {
    const inst = this.ownSpell(p, iid);
    if (!inst) return false;
    const d = this.def(inst);
    let target = opts.target;
    if (d.target && target === undefined) {
      const options = this.targetOptions(p, d)!;
      if (d.target.kind === 'line') {
        const k = await this.choose(p, { kind: 'option', text: `${d.name}: choose a lane or row`, options, optional: true });
        if (k == null) return false;
        target = k;
      } else {
        target = await this.choose(p, { kind: 'unit', text: `${d.name}: ${d.target.text}`, options, optional: true, intent: d.target.intent ?? 'harm' });
        if (target == null) return false;
      }
    }
    if (!opts.free) {
      this.pay(p, this.spellCost(p, d));
      this.pl(p).spellDiscount = 0;
    }
    const fromPurgatory = this.pl(p).purgatory.includes(inst);
    this.removeFrom(this.hand(p), inst);
    this.removeFrom(this.pl(p).spells, inst);
    this.removeFrom(this.pl(p).purgatory, inst);
    this.log(`✦ ${this.pl(p).name} cast${p === 0 ? '' : 's'} ${d.name}${opts.free ? ' for free' : ''}${fromPurgatory ? ' from Purgatory' : ''}.`);
    this.pushFx({ kind: 'cast', p, cardId: d.id, targets: this.castTargets(p, d, target) });
    if (d.flash) this.flash(d.name, d.flash);
    await this.beat(3); // let the cast card and its targets show before the effect resolves
    const ctx: SpellCtx = { keep: false };
    const b = this.s.battle;
    // Null Magic answers a spell cast in battle and happens first: the spell it answers never takes effect.
    if (b && !b.nulled && !d.nullsBattle) {
      const o = other(p);
      const nm = this.spellSources(o).find((i) => this.def(i).nullsBattle && this.spellCost(o, this.def(i)) <= this.availableSouls(o));
      if (nm && await this.choose(o, { kind: 'yesno', text: `${this.pl(p).name} cast${p === 0 ? '' : 's'} ${d.name}. Answer with Null Magic (${this.spellCost(o, this.def(nm))} soul), so it happens first and cancels it?` })) {
        await this.castSpell(o, nm.iid, {});
      }
    }
    if (b?.nulled && !d.nullsBattle && this.s.battle === b) {
      this.log(`${d.name} is cancelled by Null Magic.`);
      this.flash(d.name, 'Cancelled by Null Magic');
    } else {
      const before = b && !d.nullsBattle ? this.battleSnapshot(b) : null;
      await d.resolve?.(this, p, target, inst, ctx);
      if (b && before && this.s.battle === b) (b.spellEffects ??= []).push(this.battleDiff(b, before));
    }
    if (!ctx.keep) {
      if (fromPurgatory) { this.pl(p).purgatory.unshift({ ...inst, faceDown: true }); this.log(`${d.name} is Drowned.`); }
      else this.pl(p).purgatory.push(inst);
    }
    this.pl(p).castThisTurn++;
    for (const src of this.activeUnits()) if (src.owner === p && this.alive(src)) await this.topDef(src).onAllyCast?.(this, src, d);
    await this.checkStatics();
    this.checkWin();
    return true;
  }

  /**
   * Goblin Mage / Fae Sprite / Shadow Fae: cast a spell from hand or Spell Pool for free, ignoring phase.
   * Primeval Dragon (paid): the same, but the spell's soul cost is paid as usual, so only one p can afford is offered.
   * `kind`: plain spells only (false), battle spells only (true, needs a battle), or either ('any').
   */
  async castFromAbility(p: PlayerId, filter: (d: CardDef) => boolean, source: string, kind: boolean | 'any' = false, paid = false) {
    const opts = this.spellSources(p).filter((i) => {
      const d = this.def(i);
      if (d.type !== 'spell' || !filter(d)) return false;
      if (this.s.battle?.nulled) return false; // Null Magic: nothing more is cast this battle
      if (paid && this.spellCost(p, d) > this.availableSouls(p)) return false;
      if (kind !== 'any' && !!d.battle !== kind) return false;
      if (d.battle && !this.s.battle) return false;
      const t = this.targetOptions(p, d);
      return (!t || t.length) && (!d.canCast || d.canCast(this, p));
    });
    if (!opts.length) return;
    const ids: number[] = await this.choose(p, { kind: 'cards', text: `${source}: cast a spell ${paid ? 'by paying its cost' : 'for free'}?`, options: opts, min: 0, max: 1, intent: 'best' });
    if (ids.length) {
      this.flash(source, paid ? 'Casts a spell' : 'Casts a spell for free');
      await this.castSpell(p, ids[0], { free: !paid });
    }
  }

  // ---------- statics & win ----------
  async checkStatics() {
    // Undead Lightkeeper: other creatures in its lane lose Stealth.
    for (let guard = 0; guard < 9; guard++) {
      const victim = this.s.units.find((u) => u.faceDown && this.laneStripped(u));
      if (!victim) break;
      await this.reveal(victim);
    }
  }
  /** Player p gives up: the opponent wins, and any pending choice or bot turn stops at its next step. */
/** Turns without a death or a score after which the game counts as stalled. */
  static STALL_TURNS = 12;
  /** The position, for spotting repeats: every unit and its state, plus how many cards each player holds where. */
  signature(): string {
    const s = this.s;
    const units = s.units.map((u) => `${u.owner}${u.pos.r}${u.pos.c}:${u.stack.map((i) => i.cardId).join('+')}:${u.damage}:${u.buff}:${u.faceDown ? 1 : 0}`).sort().join('|');
    const zones = s.players.map((p) => [p.hand.length, p.spells.length, p.deck.length, p.souls.length, p.purgatory.length, p.points].join(',')).join('/');
    return `${s.active}#${units}#${zones}`;
  }
  /** Is the game going round in circles: a position seen before, or many turns with nothing dying or scoring? */
  stalled(): string | null {
    const s = this.s;
    const h = s.history ?? [];
    const earlier = h.slice(0, -1);
    if (earlier.includes(h[h.length - 1]) || earlier.includes(this.signature())) return 'the same position has come around again';
    if (s.turn - (s.lastProgressTurn ?? 0) >= Game.STALL_TURNS) return `nothing has died or scored for ${s.turn - (s.lastProgressTurn ?? 0)} turns`;
    return null;
  }
  /**
   * Would the bot (player `p`) agree to a draw? Always, if the game is looping or stalled, or the match is frozen;
   * otherwise it plays on while it still sees a way to win.
   */
  botAcceptsDraw(_p: PlayerId, frozen = false): { accept: boolean; reason: string } {
    if (frozen) return { accept: true, reason: 'the match has stopped moving' };
    const why = this.stalled();
    return why ? { accept: true, reason: why } : { accept: false, reason: 'it still sees a way to win' };
  }
  /** Both players agree to a draw: the match ends at once (any pending choice or bot turn stops at its next step). */
  agreeDraw() {
    if (this.s.winner !== null) return;
    this.s.winner = 'draw';
    this.log('Both souls lay down their arms: the match is a draw.');
    this.emit();
  }

  concede(p: PlayerId) {
    if (this.s.winner !== null) return;
    this.s.winner = other(p);
    this.log(`${this.pl(p).name} ${p === 0 ? 'concede' : 'concedes'}.`);
    this.emit();
  }
  checkWin() {
    if (this.s.winner !== null) throw new GameOver();
    for (const p of [0, 1] as PlayerId[]) {
      if (this.pl(p).points >= WIN_POINTS) {
        this.s.winner = p;
        this.log(`★ ${this.pl(p).name} ${p === 0 ? 'win' : 'wins'} the Highest Plateau!`);
        throw new GameOver();
      }
    }
  }

  // ---------- turn structure ----------
  async startTurn() {
    const s = this.s;
    const p = s.active;
    s.phase = 'cast'; s.moved = false; s.summoned = false; s.deathsThisTurn = 0;
    s.history = [...(s.history ?? []).slice(-60), this.signature()];
    for (const q of [0, 1] as PlayerId[]) this.pl(q).castThisTurn = 0;
    this.log(`— Turn ${s.turn}: ${this.pl(p).name} —`);
    for (const u of this.activeUnits()) if (u.owner === p && this.alive(u)) await this.topDef(u).onTurnStart?.(this, u);
    for (const u of this.activeUnits()) if (this.alive(u)) await this.topDef(u).onAnyTurnStart?.(this, u);
    const need = this.handSize(p) - this.hand(p).length;
    if (need > 0) {
      await this.draw(p, need);
      for (const u of this.activeUnits()) if (u.owner === p && this.alive(u)) await this.topDef(u).afterDraw?.(this, u);
    }
    await this.checkStatics();
  }
  async endTurn() {
    const s = this.s;
    for (const u of [...s.units]) if (this.alive(u) && this.active(u)) await this.topDef(u).onTurnEnd?.(this, u);
    for (const u of s.units) {
      const keep = u.attachments.filter((a) => a.expiresTurn === undefined || a.expiresTurn > s.turn);
      for (const a of u.attachments) if (!keep.includes(a)) { this.pl(a.owner).purgatory.push({ iid: a.iid, cardId: a.cardId }); this.log(`${this.def(a.cardId).name} withers away.`); }
      u.attachments = keep;
    }
    for (const u of s.units) { u.damage = 0; u.turnBuff = 0; } // damage heals and "this turn" Power fades at the end of every turn
    for (const q of [0, 1] as PlayerId[]) {
      const ql = this.pl(q);
      const moving = ql.hand.filter((i) => this.def(i).type === 'spell');
      if (!moving.length) continue;
      ql.hand = ql.hand.filter((i) => !moving.includes(i));
      ql.spells.push(...moving);
      this.log(`${ql.name} move${q === 0 ? '' : 's'} ${moving.length} spell${moving.length > 1 ? 's' : ''} to the Spell Pool.`);
    }
    const pl = this.pl(s.active);
    pl.tempSouls = 0; pl.spellDiscount = 0;
    s.active = other(s.active);
    s.turn++;
    if (s.turn > TURN_LIMIT) { s.winner = 'draw'; this.log('The souls grow weary — the match is a draw.'); throw new GameOver(); }
    await this.startTurn();
  }

  // ---------- public actions (validated) ----------
  movableUnits(p: PlayerId) {
    if (this.s.active !== p || this.s.moved || this.s.phase === 'end' || this.s.phase === 'summon' && this.s.moved) return [];
    return this.unitsOf(p).filter((u) => this.canCommand(u) && (this.moveOptions(u).length || this.commandAvailable(u)));
  }
  commandAvailable(u: Unit) {
    const c = this.active(u) ? this.topDef(u).command : undefined;
    return !!c && this.canCommand(u) && c.can(this, u);
  }
  canMovePhase(p: PlayerId) { return this.s.active === p && !this.s.moved && (this.s.phase === 'cast' || this.s.phase === 'move') && !this.s.winner; }
  canSummonPhase(p: PlayerId) { return this.s.active === p && !this.s.summoned && this.s.phase !== 'end' && !this.s.winner; }

  castAction(p: PlayerId, iid: number, target?: any) {
    return this.run(async () => { if (this.canCastNow(p, iid, false)) await this.castSpell(p, iid, { target }); });
  }
  moveAction(p: PlayerId, uid: number, dest: Pos) {
    return this.run(async () => {
      const u = this.unit(uid);
      if (!u || u.owner !== p || !this.canMovePhase(p) || !this.canCommand(u)) return;
      if (!this.moveOptions(u).some((x) => samePos(x, dest))) return;
      this.s.moved = true; this.s.phase = 'summon';
      await this.doMove(u, dest, true);
      await this.checkStatics();
    });
  }
  commandAction(p: PlayerId, uid: number) {
    return this.run(async () => {
      const u = this.unit(uid);
      if (!u || u.owner !== p || !this.canMovePhase(p) || !this.commandAvailable(u)) return;
      this.s.moved = true; this.s.phase = 'summon';
      const c = this.topDef(u).command!;
      this.log(`${this.pl(p).name} command${p === 0 ? '' : 's'} ${this.topDef(u).name}: ${c.text}`);
      await c.run(this, u);
      await this.checkStatics();
    });
  }
  summonAction(p: PlayerId, iid: number, pos: Pos, faceDown: boolean) {
    return this.run(async () => {
      const i = this.hand(p).find((x) => x.iid === iid);
      if (!i || !this.canSummonPhase(p)) return;
      if (!this.summonSpaces(p, i).some((x) => samePos(x, pos))) return;
      const fd = faceDown && !!this.def(i).kw?.stealth && !this.unitAt(pos);
      this.s.summoned = true; this.s.moved = true; this.s.phase = 'end';
      this.removeFrom(this.hand(p), i);
      const at = await this.paySummon(p, i, pos);
      if (!at) { this.hand(p).push(i); this.log(`${this.def(i).name} has no room to be summoned.`); return; }
      await this.summonCard(p, i, at, fd && !this.unitAt(at));
    });
  }
  /** Skip ahead: cast -> move -> summon -> end. */
  advancePhase(p: PlayerId) {
    return this.run(async () => {
      if (this.s.active !== p) return;
      const order: GameState['phase'][] = ['cast', 'move', 'summon', 'end'];
      const k = order.indexOf(this.s.phase);
      this.s.phase = order[Math.min(3, k + 1)];
      if (this.s.phase === 'summon') this.s.moved = true;
      if (this.s.phase === 'end') { this.s.moved = true; this.s.summoned = true; }
    });
  }
  endTurnAction(p: PlayerId) {
    return this.run(async () => { if (this.s.active === p && !this.s.winner) { await this.endTurn(); } });
  }
  startAction() { return this.run(() => this.startTurn()); }
}
