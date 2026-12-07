// A mirror of an online game (the campaign) the server is running, from this player's seat. The campaign screen
// reads it like a local game (lookups such as costs and readiness work on the mirrored state); every action is sent
// to the server, which checks it and sends back the new state.
import { Campaign, type CampaignState, type EngageOpts, type OpenedPack, type PackSet, type ScenarioResult, addToCollection, loadCollection } from '../campaign/campaign';
import type { WorldRegion, Exit } from '../campaign/world';
import type { SkillId } from '../campaign/skills';
import type { GameAction } from './campaign-view';
import type { LiveMatch } from './protocol';
import { signedIn } from '../storage';

const PRIZES_KEY = 'hollowlands.online.prizes';

export class OnlineCampaign extends Campaign {
  readonly online = true;
  /** A bot has taken this player's seat (they timed out three times). */
  absent = false;
  /** This is the player's own solo game (on their account). */
  solo = false;
  /** Other players' matches being fought now, which this player may watch. */
  live: LiveMatch[] = [];
  /** Watch one of them (the server sends it as a spectated match). */
  watch?: (matchId: string) => void;
  constructor(private sendAction: (a: GameAction) => void, public gameId: string, view: CampaignState, me: number) {
    super(view);
    this.me = me;
  }

  /** A new view from the server. */
  applyView(view: CampaignState, me: number, timer: { label: string; left: number } | null, absent: boolean, live: LiveMatch[] = []) {
    this.s = view;
    this.live = live;
    this.me = me;
    this.timer = timer ? { label: timer.label, until: Date.now() + timer.left * 1000 } : null;
    this.absent = absent;
    this.keepPrizes();
    this.emit();
  }
  /**
   * Prize cards this player has opened join this browser's collection. (Until accounts, the collection lives in the
   * browser; the server decides what's in each pack.)
   */
  private keepPrizes() {
    if (signedIn()) return; // signed in, the server adds them to the account
    const opened = this.human.prizes?.opened ?? [];
    let seen: Record<string, number> = {};
    try { seen = JSON.parse(localStorage.getItem(PRIZES_KEY) ?? '{}'); } catch { /* fresh */ }
    const done = seen[this.gameId] ?? 0;
    if (opened.length <= done) return;
    const before = loadCollection();
    for (const pack of opened.slice(done)) {
      pack.fresh = pack.cards.flatMap((id, k) => ((before[id] ?? 0) === 0 && pack.cards.indexOf(id) === k ? [k] : []));
      for (const id of pack.cards) { addToCollection(id); before[id] = (before[id] ?? 0) + 1; }
    }
    seen[this.gameId] = opened.length;
    localStorage.setItem(PRIZES_KEY, JSON.stringify(seen));
  }

  // ───── actions go to the server ─────
  override draftPick(idx: number) { this.sendAction({ fn: 'draftPick', idx }); }
  override setBuild(_seat: number, cards: string[]) {
    // Shown at once (the server confirms it), so building a deck feels immediate.
    this.human.build = [...cards];
    this.emit();
    this.sendAction({ fn: 'setBuild', cards });
    return true;
  }
  override finishBuild() { this.sendAction({ fn: 'finishBuild' }); }
  override chooseRegion(_seat: number, region: WorldRegion) { this.sendAction({ fn: 'chooseRegion', region }); }
  override travel(_seat: number, exit: Exit) { this.sendAction({ fn: 'travel', exit }); return true; }
  override bind(_seat: number, key: number) { this.sendAction({ fn: 'bind', key }); return true; }
  override engage(_seat: number, idx: number, opts: EngageOpts = {}): ScenarioResult | null { this.sendAction({ fn: 'engage', idx, opts }); return null; }
  override pickSpell(_seat: number, cardId: string) { this.sendAction({ fn: 'pickSpell', cardId }); }
  override removeCard(_seat: number, cardId: string) { this.sendAction({ fn: 'removeCard', cardId }); }
  override returnHome(_seat?: number) { this.sendAction({ fn: 'returnHome' }); }
  override recall(_seat?: number) { this.sendAction({ fn: 'recall' }); }
  override learn(_seat: number, id: SkillId) { this.sendAction({ fn: 'learn', id }); return true; }
  override conjure(_seat: number, cardId: string) { this.sendAction({ fn: 'conjure', cardId }); return true; }
  override openPrize(set: PackSet): OpenedPack | null { this.sendAction({ fn: 'openPrize', set }); return null; }
  override finishPrizes() { this.sendAction({ fn: 'finishPrizes' }); }
  /** Battle a wild husk: the server starts the match. */
  requestBattle(key: number, wager: number) { this.sendAction({ fn: 'battle', key, wager }); }
  /** Challenge another player's shade here: the server starts the match (a bot plays their deck). */
  requestChallenge(target: number, wager: number) { this.sendAction({ fn: 'challenge', target, wager }); }
  // The server runs the bots and the other duels.
  override async runBots() {}
  override async simulateDuels() {}
  override finishDuels() {}
  override finishBracketRound() {}
}
