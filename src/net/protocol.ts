// Messages between the browser and the online game server (JSON over one WebSocket at /ws).
import type { Choice, Fx, GameState, PlayerId } from '../game/types';
import type { Look } from '../campaign/profile';
import type { Action } from './view';
import type { CampaignState } from '../campaign/campaign';
import type { GameAction } from './campaign-view';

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
  | { t: 'leave' }
  // ── Full games (the campaign), 2 to 8 players ──
  /** Host a game with this many seats (empty seats are filled with bots when it starts). */
  | { t: 'hostGame'; seats: number }
  | { t: 'joinGame'; code: string }
  /** Join any open game that's waiting for players (or host a new one if there's none). */
  | { t: 'quickGame' }
  /** The host starts the game (bots take the empty seats). */
  | { t: 'startGame' }
  | { t: 'leaveGame' }
  | { t: 'gameAction'; action: GameAction }
  /** Watch another player's match in the same game (one of the game's `live` matches), or stop watching. */
  | { t: 'watch'; matchId: string }
  | { t: 'unwatch' }
  /** Back into a game after a reload. `solo`: it was your solo game (if it has been put away, it's picked up again). */
  | { t: 'rejoinGame'; gameId: string; key: string; solo?: boolean }
  // ── Solo games (signed in): run on the server like any game, so their prizes are real ──
  /** A new solo game: you and bots, this many seats in all. */
  | { t: 'soloGame'; seats: number }
  /** Back to your saved solo game. */
  | { t: 'resumeSolo' }
  /** Give up your saved solo game. */
  | { t: 'abandonSolo' };

/** What the browser knows of its own account. */
export interface AccountView {
  id: string; data: Record<string, string>;
  /** The cards this account can build and play with (in dev test mode, the whole card pool). */
  collection: Record<string, number>;
  hasSolo: boolean;
  /** An admin (sees the Dev tools menu). */
  admin?: boolean;
  /** Dev test mode: the whole card pool unlocked for testing the metagame. */
  devTest?: boolean;
  /** Pure Soul, the market's currency. */
  pureSoul?: number;
  /** What the account has bought from today's market stall. */
  market?: { day: number; bought: number[] };
}

/** A match being fought inside a full game, open to the other players to watch. */
export interface LiveMatch { id: string; title: string; names: [string, string] }

/** A game being gathered: who has joined so far. */
export interface LobbyView { code: string; seats: number; members: { name: string; look: Look; host: boolean }[]; youHost: boolean; quick: boolean }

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
  /** Seconds left on this player's move (online matches have a 1-minute clock per decision). */
  timeLeft?: number;
}

/** Server → browser. */
export type ServerMsg =
  | { t: 'welcome' }
  | { t: 'queued'; waiting: number }
  | { t: 'room'; code: string }
  | { t: 'error'; msg: string }
  /** A match has started. Keep matchId and seatKey to rejoin after a dropped connection. */
  | { t: 'match'; matchId: string; seatKey: string; you: { name: string; look: Look }; opp: { name: string; look: Look };
      /** In a full game: what the battle is, the region it's fought in (for its look and music), and the wild husk's sprite. */
      title?: string; theme?: string; oppSprite?: string;
      /** Both sides are shown as souls (a challenge between players in the wilds). */
      souls?: boolean }
  | ({ t: 'state' } & MatchView)
  | { t: 'ended'; winner: PlayerId | 'draw' | null; reason: string }
  | { t: 'lobby'; lobby: LobbyView | null }
  /** A full game: this player's view of it, their seat, and the key to rejoin it later. */
  | { t: 'game'; gameId: string; key: string; me: number; view: CampaignState; solo?: boolean;
      /** The clock running on this player now (seconds left), and whether a bot has taken their seat. */
      timer: { label: string; left: number } | null; absent: boolean;
      /** Other players' matches being fought right now, which this player can watch. */
      live?: LiveMatch[] }
  /** Spectating: the match being watched, seen from its first player's side with every hidden card kept hidden. */
  | { t: 'watchStart'; matchId: string; title?: string; theme?: string; oppSprite?: string; souls?: boolean; looks: [Look, Look] }
  | { t: 'watchState'; s: GameState; fx: Fx[]; busy: boolean }
  | { t: 'watchEnded'; winner: PlayerId | 'draw' | null }
  | { t: 'gameOver' }
  /** The signed-in account changed on the server (prize cards, career): the browser's copy. */
  | { t: 'account'; me: AccountView };

export const ROOM_CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I
