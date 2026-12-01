// Messages between the browser and the online game server (JSON over one WebSocket at /ws).
import type { Choice, Fx, GameState, PlayerId } from '../game/types';
import type { Look } from '../campaign/profile';
import type { Action } from './view';

/** Browser → server. */
export type ClientMsg =
  | { t: 'hello'; name: string; look: Look }
  /** Matchmaking: pair me with the next player looking for a duel. */
  | { t: 'queue'; deck: string[] }
  | { t: 'cancelQueue' }
  /** Room codes: host a private duel, or join one with its code. */
  | { t: 'createRoom'; deck: string[] }
  | { t: 'joinRoom'; code: string; deck: string[] }
  | { t: 'cancelRoom' }
  /** In a match: an action, or the answer to the prompt this player was sent. */
  | { t: 'action'; action: Action }
  | { t: 'answer'; v: unknown }
  /** Back in the match after a dropped connection. */
  | { t: 'rejoin'; matchId: string; seatKey: string }
  | { t: 'leave' };

/** What a player sees of the match right now (their own view: they are always player 0). */
export interface MatchView {
  s: GameState;
  /** Visual events since the last update. */
  fx: Fx[];
  /** The choice this player must make now, if any. */
  prompt: Choice | null;
  busy: boolean;
  /** A draw offer: 'sent' (by you, waiting) or 'received' (from the opponent). */
  draw: 'none' | 'sent' | 'received';
  /** The opponent has dropped and has this many seconds left to come back before forfeiting. */
  oppAway?: number;
}

/** Server → browser. */
export type ServerMsg =
  | { t: 'welcome' }
  | { t: 'queued'; waiting: number }
  | { t: 'room'; code: string }
  | { t: 'error'; msg: string }
  /** A match has started. Keep matchId and seatKey to rejoin after a dropped connection. */
  | { t: 'match'; matchId: string; seatKey: string; you: { name: string; look: Look }; opp: { name: string; look: Look } }
  | ({ t: 'state' } & MatchView)
  | { t: 'ended'; winner: PlayerId | 'draw' | null; reason: string };

export const ROOM_CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
