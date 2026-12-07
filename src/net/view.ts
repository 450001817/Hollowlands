// What one player is allowed to see of an online match, and the seat transform.
//
// The server runs the real match. Each player receives a *view*: the state with everything they mustn't know replaced
// by Hidden cards, and, for the player in seat 1, turned around so they are always player 0 at the bottom of the board
// (the battle screen is written from player 0's side). Prompts and visual events travel the same way, and actions and
// answers coming back are turned around again before the server applies them.
//
// Hidden from a viewer: the opponent's hand and Spell Pool, both decks (only their size shows), Drowned (face-down)
// cards in Purgatory, the cards in face-down husks they don't own, the random seed and the position history.
import { HIDDEN_CARD } from '../game/cards';
import type { BattleState, Choice, Fx, GameState, Inst, PlayerId, PlayerState, Pos, Unit } from '../game/types';

const hide = (i: Inst): Inst => ({ iid: i.iid, cardId: HIDDEN_CARD.id, ...(i.faceDown ? { faceDown: true } : {}) });

// ───── the seat transform (seat 1 sees the board rotated 180° with the players swapped) ─────
/** Board rows -1..3 and columns 0..2: rotating swaps the ends. Kill Zones (-1, 3) map onto each other. */
export const flipPos = (p: Pos): Pos => ({ r: 2 - p.r, c: 2 - p.c });
export const flipPlayer = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);
/** A spell's line target: 0-2 are columns, 3-5 rows. */
export const flipLine = (t: number): number => (t < 3 ? 2 - t : 3 + (2 - (t - 3)));
const pair = <T>(x: [T, T]): [T, T] => [x[1], x[0]];

function flipState(s: GameState): GameState {
  const fp = flipPlayer;
  return {
    ...s,
    players: pair(s.players),
    units: s.units.map((u) => ({ ...u, owner: fp(u.owner), pos: flipPos(u.pos), attachments: u.attachments.map((a) => ({ ...a, owner: fp(a.owner) })) })),
    first: fp(s.first),
    active: fp(s.active),
    winner: s.winner === null || s.winner === 'draw' ? s.winner : fp(s.winner),
    battle: s.battle ? flipBattle(s.battle) : null,
    recycle: s.recycle ? pair(s.recycle) : s.recycle,
  };
}
const flipBattle = (b: BattleState): BattleState => ({ ...b, from: flipPos(b.from), at: flipPos(b.at), resummon: pair(b.resummon) });

/** A visual event, as the viewer sees it. */
export function fxFor(f: Fx, seat: PlayerId): Fx {
  if (seat === 0) return f;
  switch (f.kind) {
    case 'cast': return { ...f, p: flipPlayer(f.p) };
    case 'breach': return { ...f, p: flipPlayer(f.p), col: 2 - f.col };
    case 'death': return { ...f, pos: flipPos(f.pos) };
    case 'battle': return { ...f, att: { ...f.att, owner: flipPlayer(f.att.owner) }, def: { ...f.def, owner: flipPlayer(f.def.owner) } };
    default: return f;
  }
}

// ───── redaction ─────
function redactPlayer(pl: PlayerState, mine: boolean): PlayerState {
  return {
    ...pl,
    deck: pl.deck.map(hide),
    hand: mine ? pl.hand : pl.hand.map(hide),
    spells: mine ? pl.spells : pl.spells.map(hide),
    // Drowned cards lie face down in Purgatory: nobody sees what they were.
    purgatory: pl.purgatory.map((i) => (i.faceDown ? hide(i) : i)),
  };
}
function redactUnit(u: Unit, seat: PlayerId | null): Unit {
  if (!u.faceDown || u.owner === seat) return u;
  return { ...u, stack: u.stack.map(hide) };
}

/**
 * The match as one seat may see it: redacted, and turned so the viewer is player 0. A spectator sees it from seat 0's
 * side with nothing hidden revealed: both hands, both Spell Pools and every face-down husk stay hidden.
 */
export function viewFor(s: GameState, seat: PlayerId, spectator = false): GameState {
  const red: GameState = {
    ...s,
    players: [redactPlayer(s.players[0], !spectator && seat === 0), redactPlayer(s.players[1], !spectator && seat === 1)],
    units: s.units.map((u) => redactUnit(u, spectator ? null : seat)),
    rng: 0,
    history: [],
  };
  // Detached copy, so later changes to the server's state never leak into a view already sent.
  const out = structuredClone(red);
  return seat === 0 ? out : flipState(out);
}

// ───── prompts, answers and actions ─────
/** A prompt for this seat, turned to its view. */
export function choiceFor(c: Choice, seat: PlayerId): Choice {
  if (seat === 0 || c.kind !== 'space') return c;
  return { ...c, options: c.options.map(flipPos) };
}
/** An answer from this seat, turned back to the server's frame. Space answers are positions; others are ids. */
export function answerFrom(c: Choice, v: unknown, seat: PlayerId): unknown {
  if (seat === 0 || c.kind !== 'space' || !v || typeof v !== 'object') return v;
  return flipPos(v as Pos);
}

/** What a player can ask the server to do (every one is validated by the engine before it happens). */
export type Action =
  | { kind: 'summon'; iid: number; pos: Pos; faceDown: boolean }
  | { kind: 'move'; uid: number; dest: Pos }
  | { kind: 'command'; uid: number }
  | { kind: 'cast'; iid: number; target?: number; line?: boolean }
  | { kind: 'advance' }
  | { kind: 'endTurn' }
  | { kind: 'concede' }
  | { kind: 'offerDraw' }
  | { kind: 'answerDraw'; accept: boolean };

/** An action from this seat, turned back to the server's frame. */
export function actionFrom(a: Action, seat: PlayerId): Action {
  if (seat === 0) return a;
  switch (a.kind) {
    case 'summon': return { ...a, pos: flipPos(a.pos) };
    case 'move': return { ...a, dest: flipPos(a.dest) };
    case 'cast': return a.line && typeof a.target === 'number' ? { ...a, target: flipLine(a.target) } : a;
    default: return a;
  }
}
