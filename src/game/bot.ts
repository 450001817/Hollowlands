// The Hollowlands opponent.
//
// It plans a whole turn on cloned games: every cast is judged by the best move and summon that can follow it, every
// move by the best summon after it, and the strongest few plans are then tested against the opponent's best reply
// (two-ply). Positions are scored by `evaluate`, which knows the game is won by a single creature crossing into the
// Kill Zone: a creature that can cross on its next turn is a decisive threat, so the bot races its own threats and
// answers the opponent's. Choices inside effects ("pick a creature", "pick a space") use quick rules of thumb.
import { Game, GameOver, other, scoreRow } from './engine';
import { breathe } from './breathe';
import { UNKNOWN_CARD, UNKNOWN_HUSK } from './cards';
import type { Agent, Choice, Inst, PlayerId, Pos, Unit } from './types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type BotAction =
  | { t: 'cast'; iid: number; target?: any }
  | { t: 'move'; uid: number; dest: Pos }
  | { t: 'command'; uid: number }
  | { t: 'summon'; iid: number; pos: Pos; faceDown: boolean };

/** Rough worth of a card in hand (used for discards, "best card" picks and hand value). */
export function cardValue(g: Game, i: Inst) {
  const d = g.def(i);
  if (d.type === 'creature') return (d.power ?? 0) + (d.souls ?? 0) * 0.5 + Object.keys(d.kw ?? {}).length + (d.kw?.rush ? 1 : 0);
  return (d.cost ?? 0) * 0.6 + 2;
}
/** What hiding a husk is worth to its owner: the opponent has to guess, and an Ambush is still to come. */
const HIDDEN_BONUS = 2, AMBUSH_BONUS = 3;
const progress = (u: Unit) => (u.owner === 0 ? 2 - u.pos.r : u.pos.r);
/** A face-down husk's Power once it is revealed (its abilities count again), for its owner's own planning. */
function revealedPower(g: Game, u: Unit) {
  if (!u.faceDown) return g.power(u);
  u.faceDown = false;
  try { return g.power(u); } finally { u.faceDown = true; }
}
/** Power as `viewer` sees it: an enemy's face-down husk could be anything (call it 3); one's own, its real strength. */
const seenPower = (g: Game, u: Unit, viewer: PlayerId) => (u.faceDown ? (u.owner !== viewer ? 3 : revealedPower(g, u)) : g.power(u));

/** Can this creature step into its Kill Zone on its owner's next turn (as things stand)? */
export function canCrossNextTurn(g: Game, u: Unit): boolean {
  if (!g.alive(u) || !g.canCommand(u)) return false;
  if (progress(u) < 1) return false; // two rows away even with Rush
  const s = g.s;
  const turn = s.turn;
  s.turn = turn + (s.active === u.owner ? 2 : 1); // "next turn" for effects like Frozen Fae's
  try { return g.moveOptions(u).some((x) => x.r === scoreRow(u.owner)); } finally { s.turn = turn; }
}

/**
 * Can one of `by`'s husks reach the space `target` stands on in its next Move phase, at least as strong as it looks?
 * (A threat nobody can strike at will cross: only a spell could still save the game.)
 */
function canStrike(g: Game, target: Unit, by: PlayerId): boolean {
  const need = seenPower(g, target, by);
  for (const u of g.unitsOf(by)) {
    if (!g.canCommand(u) || seenPower(g, u, by) < need) continue;
    if (g.moveOptions(u).some((x) => x.r === target.pos.r && x.c === target.pos.c)) return true;
  }
  return false;
}
/** A Horde's cards beyond the first: each keeps most of a husk's worth (it fights on when the top card falls). */
const HORDE_CARD = 11;
/** A threat that crosses next turn and that the other side can't strike at with any husk. */
const UNANSWERED = 4000;

/**
 * Set-ups that pay off over several turns, which a one-turn search can't see for itself:
 * - a carrier (Kelpie) beside husks that can't move on their own (Island Tortoise) is what moves them, so each one it
 *   stands beside counts, more the further forward it is;
 * - with Krusc in hand, every back-row space holding one of p's husks is a step towards summoning it.
 */
function planBonus(g: Game, p: PlayerId): number {
  let v = 0;
  for (const u of g.s.units) {
    if (u.owner !== p || u.faceDown || g.topDef(u).passengers !== 'allAdjacent' || !g.canCommand(u)) continue;
    for (const x of g.adjacentUnits(u.pos)) if (x.owner === p && !x.faceDown && !g.canCommand(x) && g.canMoveUnit(x)) v += 5 + progress(x) * 4;
  }
  if (g.hand(p).some((i) => i.cardId === 'KruscVoracious')) {
    const back = g.s.units.filter((u) => u.owner === p && u.pos.r === (p === 0 ? 2 : 0)).length;
    v += back * 4 + (back === 3 ? 10 : 0);
  }
  return v;
}

/**
 * How good the position is for p. `pNext`: p takes the next turn (otherwise the opponent does). A creature that can
 * cross into its Kill Zone on the next turn of whoever moves next is as good as a win for them.
 */
export function evaluate(g: Game, p: PlayerId, pNext = false): number {
  const s = g.s;
  const o = other(p);
  if (s.winner === p) return 1e6;
  if (s.winner === o) return -1e6;
  if (s.winner === 'draw') return -50;
  let v = 0;
  let myThreats = 0, theirThreats = 0;
  for (const u of s.units) {
    const mine = u.owner === p;
    const pw = Math.max(0, seenPower(g, u, p));
    const prog = progress(u);
    let val = 8 + pw * 3 + u.stack.length * 2 + prog * 3 + (prog === 2 ? 6 : 0);
    if (u.stack.length > 1 && !u.faceDown && g.topDef(u).kw?.horde) val += (u.stack.length - 1) * HORDE_CARD;
    if (mine && u.faceDown) val += HIDDEN_BONUS + (g.topDef(u).onAmbush ? AMBUSH_BONUS : 0);
    // Exposed to a stronger enemy next to it: likely to die.
    const foes = g.adjacentUnits(u.pos, true).filter((x) => x.owner !== u.owner);
    if (foes.some((x) => seenPower(g, x, p) > pw)) val -= pw * 1.5 + 4;
    // An enemy that has reached the back row and is not stopped is close to winning.
    if (canCrossNextTurn(g, u)) {
      if (mine) { myThreats++; if (!pNext && !canStrike(g, u, o)) v += UNANSWERED * 0.4; }
      else { theirThreats++; if (pNext && !canStrike(g, u, p)) v -= UNANSWERED; }
    }
    // Holding a lane in front of an enemy's path home is worth something too.
    v += mine ? val : -val;
  }
  v += planBonus(g, p) - planBonus(g, o);
  if (pNext) { v += myThreats ? 2e5 : 0; v -= theirThreats * 35; }
  else { v -= theirThreats ? 2e5 : 0; v += myThreats * 35; }
  const me = s.players[p], them = s.players[o];
  v += me.hand.reduce((a, i) => a + 1.5 + cardValue(g, i) * 0.4, 0) + me.spells.reduce((a, i) => a + 1 + cardValue(g, i) * 0.3, 0);
  v -= them.hand.length * 2.5 + them.spells.length * 1.5;
  v += g.availableSouls(p) * 1.2 - g.availableSouls(o);
  return v;
}

// ───────────── Quick answers for choices inside effects ─────────────
export class HeuristicAgent implements Agent {
  async choose(g: Game, p: PlayerId, c: Choice): Promise<any> {
    switch (c.kind) {
      case 'yesno': return true;
      case 'option': return 0;
      case 'unit': return c.intent === 'swap' && c.from != null ? pickSwap(g, p, c.from, c.options, !!c.optional) : pickUnit(g, p, c.options, c.intent, !!c.optional);
      case 'units': {
        const picks = c.intent === 'own' ? c.options.filter((id) => g.unit(id)?.owner === p) : [];
        return picks.length >= c.min ? picks.slice(0, c.max) : c.options.slice(0, c.min);
      }
      case 'space': return pickSpace(g, p, c.options, c.intent);
      case 'cards': {
        const sorted = [...c.options].sort((a, b) => cardValue(g, a) - cardValue(g, b));
        if (c.intent === 'best' || c.intent === 'take') return sorted.reverse().slice(0, Math.max(c.min, c.max)).map((i) => i.iid);
        return sorted.slice(0, c.min).map((i) => i.iid);
      }
      case 'battleSpell': return quickBattleSpell(g, p, c.options);
    }
  }
}

/** How much an enemy creature matters: a creature that can win next turn first, then the furthest and strongest. */
function danger(g: Game, viewer: PlayerId, u: Unit) {
  return (canCrossNextTurn(g, u) ? 1000 : 0) + progress(u) * 12 + seenPower(g, u, viewer) * 3 + u.stack.length * 2;
}

/**
 * Fae Matron: which husk to trade places with. Each side's husks are worth more the further they stand toward the
 * enemy, so a good swap carries a strong ally forward or drags a strong enemy back.
 */
function pickSwap(g: Game, p: PlayerId, from: number, options: number[], optional = false): number | null {
  const self = g.unit(from);
  if (!self) return options[0] ?? null;
  const ahead = (r: number, owner: PlayerId) => (owner === 0 ? 2 - r : r);
  const score = (x: Unit) => {
    const m = self.pos.r, t = x.pos.r;
    let s = (ahead(t, p) - ahead(m, p)) * seenPower(g, self, p);
    if (x.owner === p) s += (ahead(m, p) - ahead(t, p)) * seenPower(g, x, p);
    else s += (ahead(t, x.owner) - ahead(m, x.owner)) * seenPower(g, x, p) * 1.5; // threats pushed back count extra
    return s;
  };
  const best = options.map((id) => g.unit(id)!).filter(Boolean).sort((a, b) => score(b) - score(a))[0];
  if (!best) return null;
  return optional && score(best) <= 0 ? null : best.uid; // a swap that helps nothing is skipped
}

function pickUnit(g: Game, p: PlayerId, options: number[], intent: string | undefined, optional: boolean): number | null {
  const us = options.map((id) => g.unit(id)!).filter(Boolean);
  const mine = us.filter((u) => u.owner === p);
  const foes = us.filter((u) => u.owner !== p);
  const byPow = (a: Unit, b: Unit) => seenPower(g, b, p) - seenPower(g, a, p);
  if (intent === 'harm') {
    if (foes.length) return foes.sort((a, b) => danger(g, p, b) - danger(g, p, a))[0].uid;
    if (optional) return null;
    return (mine.sort(byPow).reverse()[0] ?? us[0]).uid;
  }
  if (intent === 'sacrifice') return (mine.length ? mine : us).sort(byPow).reverse()[0].uid;
  // Help the creature that is furthest along, then the strongest.
  if (intent === 'help' || intent === 'own' || intent === 'forward') {
    const list = mine.length ? mine : us;
    return list.sort((a, b) => progress(b) * 10 + seenPower(g, b, p) - (progress(a) * 10 + seenPower(g, a, p)))[0]?.uid ?? null;
  }
  return us[0]?.uid ?? null;
}

function pickSpace(g: Game, p: PlayerId, options: Pos[], intent?: string): Pos {
  if (intent === 'forward') {
    const score = (x: Pos) => (p === 0 ? -x.r : x.r) * 10 - Math.abs(x.c - 1);
    return [...options].sort((a, b) => score(b) - score(a))[0];
  }
  // Summoning: onto one of our own Hordes if offered (a space holding our husk is only offered when the card can join
  // it), else guard the lane an enemy is walking down, otherwise the middle.
  const lanes = g.s.units.filter((u) => u.owner !== p).map((u) => ({ c: u.pos.c, d: danger(g, p, u) }));
  const horde = (x: Pos) => { const u = g.unitAt(x); return u && u.owner === p ? 40 + u.stack.length * 5 : 0; };
  const score = (x: Pos) => horde(x) + lanes.filter((l) => l.c === x.c).reduce((a, l) => a + l.d, 0) - Math.abs(x.c - 1);
  return [...options].sort((a, b) => score(b) - score(a))[0];
}

function quickBattleSpell(g: Game, p: PlayerId, options: number[]): number | null {
  const mine = g.combatant(p), foe = g.enemyCombatant(p);
  if (!mine || !foe) return null;
  const pm = g.power(mine), pf = g.power(foe);
  if (pm > pf) return null;
  const gap = pf - pm;
  const boosts: Record<string, number> = { Battle: 2, Bloodsurge: 4, Stalk: 4, Empower: Math.max(0, pm) };
  const ranked = options.map((iid) => ({ iid, d: g.def(g.ownSpell(p, iid)!) }))
    .sort((a, b) => (a.d.cost ?? 0) - (b.d.cost ?? 0));
  for (const { iid, d } of ranked) if ((boosts[d.id] ?? 0) > gap) return iid;
  const defending = g.isDefending(mine);
  for (const { iid, d } of ranked) {
    if (defending && ['Rebuke', 'ArcticWind', 'Pitfall'].includes(d.id)) return iid;
    if (defending && d.id === 'AcidPit' && pf - 4 < pm) return iid;
  }
  return null;
}

/** The bot used in real matches: heuristics for effect choices, simulation for battle spells. */
export class BotAgent extends HeuristicAgent {
  async choose(g: Game, p: PlayerId, c: Choice): Promise<any> {
    if (c.kind === 'battleSpell') return bestBattleSpell(g, p, c.options);
    return super.choose(g, p, c);
  }
}

const H = new HeuristicAgent();
const simAgents: [Agent, Agent] = [H, H];

/**
 * A copy of g for p to plan on, holding only what p could know: the opponent's hand, Spell Pool and deck become
 * unknown cards (as many as there are, in the same places, but they can't be played), and the opponent's face-down
 * husks become plain 3-Power husks, so the bot can't plan around cards it hasn't seen. (This works both ways: when
 * the bot plays out the opponent's reply, the opponent can't see under the bot's own face-down husks, which is what
 * makes hiding one worth it.)
 */
export function botView(g: Game, p: PlayerId): Game {
  const sim = g.clone(simAgents);
  const o = other(p);
  const them = sim.s.players[o];
  const blank = (xs: Inst[]) => xs.map((i) => ({ iid: i.iid, cardId: UNKNOWN_CARD.id }));
  them.hand = blank(them.hand); them.spells = blank(them.spells); them.deck = blank(them.deck);
  for (const u of sim.s.units) if (u.owner === o && u.faceDown) u.stack = u.stack.map((i) => ({ iid: i.iid, cardId: UNKNOWN_HUSK.id }));
  return sim;
}

async function scoreBattle(g: Game, p: PlayerId, iid: number | null): Promise<number> {
  const sim = botView(g, p);
  try {
    if (iid != null) await sim.castSpell(p, iid, {});
    if (sim.s.battle) await sim.resolveBattle();
  } catch (e) { if (!(e instanceof GameOver)) return -Infinity; }
  sim.s.battle = null;
  // After the battle, whoever's turn it isn't moves next.
  return evaluate(sim, p, sim.s.active !== p);
}
async function bestBattleSpell(g: Game, p: PlayerId, options: number[]): Promise<number | null> {
  let best: number | null = null;
  let bestScore = (await scoreBattle(g, p, null)) + 2;
  for (const iid of options) {
    const sc = await scoreBattle(g, p, iid);
    if (sc > bestScore) { bestScore = sc; best = iid; }
  }
  return best;
}

// ───────────── Turn planning ─────────────
function castCandidates(g: Game, p: PlayerId): BotAction[] {
  const out: BotAction[] = [];
  for (const iid of g.castable(p, false)) {
    const d = g.def(g.ownSpell(p, iid)!);
    const t = g.targetOptions(p, d);
    if (t) for (const target of t) out.push({ t: 'cast', iid, target: d.target?.kind === 'line' ? t.indexOf(target) : target });
    else out.push({ t: 'cast', iid });
  }
  return out;
}
function moveCandidates(g: Game, p: PlayerId): BotAction[] {
  if (!g.canMovePhase(p)) return [];
  const out: BotAction[] = [];
  for (const u of g.unitsOf(p)) {
    if (!g.canCommand(u)) continue;
    for (const dest of g.moveOptions(u)) out.push({ t: 'move', uid: u.uid, dest });
    if (g.commandAvailable(u)) out.push({ t: 'command', uid: u.uid });
  }
  return out;
}
function summonCandidates(g: Game, p: PlayerId): BotAction[] {
  if (!g.canSummonPhase(p)) return [];
  const out: BotAction[] = [];
  const seen = new Set<string>();
  for (const i of g.hand(p)) {
    if (seen.has(i.cardId)) continue;
    seen.add(i.cardId);
    const stealth = !!g.def(i).kw?.stealth;
    for (const pos of g.summonSpaces(p, i)) {
      out.push({ t: 'summon', iid: i.iid, pos, faceDown: false });
      if (stealth && !g.unitAt(pos)) out.push({ t: 'summon', iid: i.iid, pos, faceDown: true });
    }
  }
  return out;
}

export async function applyAction(g: Game, p: PlayerId, a: BotAction) {
  switch (a.t) {
    case 'cast': return g.castAction(p, a.iid, a.target);
    case 'move': return g.moveAction(p, a.uid, a.dest);
    case 'command': return g.commandAction(p, a.uid);
    case 'summon': return g.summonAction(p, a.iid, a.pos, a.faceDown);
  }
}

/** A copy of g with action a played (or null if it failed). */
async function after(g: Game, p: PlayerId, a: BotAction | null): Promise<Game | null> {
  await breathe(); // on the server, let other games' messages out between candidates
  const sim = botView(g, p);
  if (!a) return sim;
  try { await applyAction(sim, p, a); return sim; } catch { return null; }
}
const over = (g: Game) => g.s.winner !== null;

/** Best summon to finish the turn with (or none), judged with the opponent to move next. */
async function bestSummon(g: Game, p: PlayerId): Promise<{ a: BotAction | null; sim: Game; score: number }> {
  let best = { a: null as BotAction | null, sim: g, score: evaluate(g, p) };
  if (over(g)) return best;
  for (const a of summonCandidates(g, p)) {
    const sim = await after(g, p, a);
    if (!sim) continue;
    const sc = evaluate(sim, p) + g.rand() * 0.01;
    if (sc > best.score) best = { a, sim, score: sc };
  }
  return best;
}

type Plan = { move: BotAction | null; summon: BotAction | null; end: Game; score: number };
/** Every move (or no move), each followed by its best summon, best first. */
async function movePlans(g: Game, p: PlayerId): Promise<Plan[]> {
  const plans: Plan[] = [];
  for (const m of [null, ...moveCandidates(g, p)]) {
    const sim = await after(g, p, m);
    if (!sim) continue;
    if (over(sim)) { plans.push({ move: m, summon: null, end: sim, score: evaluate(sim, p) }); continue; }
    const s = await bestSummon(sim, p);
    plans.push({ move: m, summon: s.a, end: s.sim, score: s.score + (m ? 0 : -0.5) });
  }
  return plans.sort((a, b) => b.score - a.score);
}

/** The opponent's reply to a finished turn, played out greedily; returns the position for p afterwards. */
async function replyScore(end: Game, p: PlayerId): Promise<number> {
  if (over(end)) return evaluate(end, p, true);
  const sim = end.clone(simAgents);
  const o = other(p);
  try {
    await sim.endTurnAction(p);
    if (!over(sim) && sim.s.active === o) await playTurn(sim, o, 0, 1);
  } catch (e) { if (!(e instanceof GameOver)) return evaluate(end, p); }
  return evaluate(sim, p, true);
}

/** How many of the best plans are tested against the opponent's reply at depth 2. */
export let REPLY_PLANS = 5;
export function setReplyPlans(n: number) { REPLY_PLANS = n; }
/** Search depth: 1 = this turn only; 2 = also test the best plans against the opponent's reply. */
export type Depth = 1 | 2;

async function playTurn(g: Game, p: PlayerId, pace: number, depth: Depth) {
  const live = () => g.s.active === p && g.s.winner === null;
  // Casts: each judged by the best move + summon that can follow it.
  for (let k = 0; k < 6 && live() && g.s.phase === 'cast'; k++) {
    const without = (await movePlans(g, p))[0]?.score ?? evaluate(g, p);
    let best: BotAction | null = null, bestScore = without + 1;
    for (const a of castCandidates(g, p)) {
      const sim = await after(g, p, a);
      if (!sim) continue;
      let sc = over(sim) ? evaluate(sim, p) : ((await movePlans(sim, p))[0]?.score ?? evaluate(sim, p));
      // A cost reducer (Primordial Rune) does nothing by itself: judge it by the best spell it lets us cast next.
      if (!over(sim) && sim.pl(p).spellDiscount > g.pl(p).spellDiscount) {
        for (const b of castCandidates(sim, p)) {
          const sim2 = await after(sim, p, b);
          if (!sim2) continue;
          const sc2 = over(sim2) ? evaluate(sim2, p) : ((await movePlans(sim2, p))[0]?.score ?? evaluate(sim2, p));
          if (sc2 > sc) sc = sc2;
        }
      }
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    if (!best) break;
    await applyAction(g, p, best);
    if (pace) await sleep(pace);
  }
  if (!live()) return;
  // Move + summon, with the top plans tested against the opponent's reply.
  let plans = await movePlans(g, p);
  if (depth === 2 && plans.length > 1 && !over(plans[0].end)) {
    const top = plans.slice(0, REPLY_PLANS);
    for (const pl of top) pl.score = await replyScore(pl.end, p) + pl.score * 0.05;
    plans = top.sort((a, b) => b.score - a.score);
  }
  const plan = plans[0];
  if (plan?.move && live()) { await applyAction(g, p, plan.move); if (pace) await sleep(pace); }
  if (live()) {
    // Re-pick the summon on the real board (a battle during the move can play out differently than in the plan).
    const s = await bestSummon(g, p);
    if (s.a) { await applyAction(g, p, s.a); if (pace) await sleep(pace); }
  }
}

/** Plays out the bot's whole turn. `pace` is the pause between visible actions in ms (0 for tests). */
export async function runBotTurn(g: Game, p: PlayerId, pace = 0, depth: Depth = 2) {
  await playTurn(g, p, pace, depth);
  if (g.s.active === p && g.s.winner === null) await g.endTurnAction(p);
}
