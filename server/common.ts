import { WebSocket } from 'ws';
import type { Look } from '../src/campaign/profile';
import type { ServerMsg } from '../src/net/protocol';
import type { NetMatch } from './match';
import type { GameHost, GameLobby } from './game-host';
import type { PlayerId } from '../src/game/types';
import type { Account } from './accounts';

/** One connected browser. */
export interface Client {
  ws: WebSocket;
  name: string;
  look: Look;
  /** Duels: waiting in matchmaking or in a room. */
  queuedDeck?: string[];
  room?: string;
  /** The match this player is in right now (a duel, or a battle inside a full game). */
  match?: NetMatch;
  seat?: PlayerId;
  /** Another player's match this player is watching (full games). */
  watching?: NetMatch;
  /** Full games: the lobby they're waiting in, or the game they're playing and their seat in it. */
  lobby?: GameLobby;
  game?: GameHost;
  gameSeat?: number;
  /** The signed-in account (from the session cookie the connection was opened with). */
  account?: Account | null;
}

export const send = (c: Client | null | undefined, m: ServerMsg) => { if (c && c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(m)); };
export const log = (...a: unknown[]) => { if (process.env.QUIET !== '1') console.log(new Date().toISOString().slice(11, 19), ...a); };
