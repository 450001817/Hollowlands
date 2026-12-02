// What one player may see of an online game (the campaign), and the actions they may ask the server for.
//
// Hidden from each player: the random seed (it would predict packs, encounters and battles), the other players'
// cards (draft picks, collections, decks), the packs the others are drafting from, and the details of the others'
// runs (only where they are shows). Card ids are replaced with the Hidden card, so counts still show.
import { HIDDEN_CARD } from '../game/cards';
import type { CampaignState, CPlayer, RunState } from '../campaign/campaign';
import type { WorldRegion, Exit } from '../campaign/world';
import type { PackSet, EngageOpts } from '../campaign/campaign';

const hideAll = (ids: string[]) => ids.map(() => HIDDEN_CARD.id);

function otherRun(run: RunState | null): RunState | null {
  if (!run) return null;
  return { ...run, scenes: {}, trail: [run.scene], log: [], bound: [], gained: [], removed: [], lost: [], pending: [], debuffs: [], bounty: undefined };
}
function otherPlayer(p: CPlayer): CPlayer {
  return { ...p, deck: hideAll(p.deck), build: hideAll(p.build), run: otherRun(p.run), skills: [], soul: 0 };
}

/** How much of the game's log a player is sent (the latest lines). */
const LOG_LINES = 120;

/** The game as one seat may see it. `copy`: false shares unchanged parts with the game, for a view that is only encoded. */
export function campaignViewFor(s: CampaignState, seat: number, copy = true): CampaignState {
  const v: CampaignState = {
    ...s,
    seed: 0,
    rng: 0,
    log: s.log.length > LOG_LINES ? s.log.slice(-LOG_LINES) : s.log,
    players: s.players.map((p) => (p.seat === seat ? p : otherPlayer(p))),
    draft: s.draft && {
      ...s.draft,
      packs: s.draft.packs.map((pk, k) => (k === seat ? pk : hideAll(pk))),
      picks: s.draft.picks.map((pk, k) => (k === seat ? pk : hideAll(pk))),
      // Whether each player has picked shows; what they picked doesn't.
      chosen: s.draft.chosen?.map((x, k) => (k === seat ? x : x === null ? null : 0)),
    },
    prizes: s.players[seat]?.prizes,
  };
  return copy ? structuredClone(v) : v;
}

/** Everything a player can ask the game to do (always for their own seat; the server checks each one). */
export type GameAction =
  | { fn: 'draftPick'; idx: number }
  | { fn: 'setBuild'; cards: string[] }
  | { fn: 'finishBuild' }
  | { fn: 'chooseRegion'; region: WorldRegion }
  | { fn: 'travel'; exit: Exit }
  | { fn: 'bind'; key: number }
  | { fn: 'engage'; idx: number; opts: EngageOpts }
  | { fn: 'pickSpell'; cardId: string }
  | { fn: 'removeCard'; cardId: string }
  | { fn: 'returnHome' }
  | { fn: 'recall' }
  | { fn: 'learn'; id: string }
  | { fn: 'conjure'; cardId: string }
  /** Battle a wild hollow in this scene, wagering soul. */
  | { fn: 'battle'; key: number; wager: number }
  /** Challenge the shade of another player in this scene (a bot plays their deck; they're never interrupted). */
  | { fn: 'challenge'; target: number; wager: number }
  /** Ready for this round's duel (or standoff): it starts when both duelists are ready. */
  | { fn: 'duel' }
  | { fn: 'openPrize'; set: PackSet }
  | { fn: 'finishPrizes' };
