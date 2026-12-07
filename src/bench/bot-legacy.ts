// Frozen copy of the bot as it was before the rework, kept only to benchmark the new bot against.
// A simple opponent: greedy one-step lookahead. For each candidate action it plays the action out on a
// cloned game (where every choice is answered by cheap heuristics) and scores the resulting position.
import { Game, GameOver, other } from '../game/engine';
import type { Agent, Choice, Inst, PlayerId, Pos, Unit } from '../game/types';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type BotAction =
  | { t: 'cast'; iid: number; target?: any }
  | { t: 'move'; uid: number; dest: Pos }
  | { t: 'command'; uid: number }
  | { t: 'summon'; iid: number; pos: Pos; faceDown: boolean };

export function cardValue(g: Game, i: Inst) {
  const d = g.def(i);
  if (d.type === 'creature') return (d.power ?? 0) + (d.souls ?? 0) * 0.5 + Object.keys(d.kw ?? {}).length;
  return (d.cost ?? 0) * 0.8 + 1;
}
const progress = (u: Unit) => (u.owner === 0 ? 2 - u.pos.r : u.pos.r);
const seenPower = (g: Game, u: Unit, viewer: PlayerId) => (u.faceDown && u.owner !== viewer ? 3 : g.power(u));

export function evaluate(g: Game, p: PlayerId): number {
  const s = g.s;
  const o = other(p);
  if (s.winner === p) return 1e6;
  if (s.winner === o) return -1e6;
  if (s.winner === 'draw') return 0;
  let v = (s.players[p].points - s.players[o].points) * 90;
  for (const u of s.units) {
    const mine = u.owner === p;
    const pw = Math.max(0, seenPower(g, u, p));
    const prog = progress(u);
    let val = 8 + pw * 3 + prog * 2.5 + (prog === 2 ? 8 : 0);
    const threatened = g.adjacentUnits(u.pos, true).some((x) => x.owner !== u.owner && seenPower(g, x, p) > pw);
    if (threatened) val -= pw * 1.5 + 3;
    v += mine ? val : -val;
  }
  v += s.players[p].hand.length * 2.5 + s.players[p].spells.length * 2 - s.players[o].hand.length * 2 - s.players[o].spells.length * 1.5;
  v += g.availableSouls(p) * 1.2 - g.availableSouls(o);
  return v;
}

/** Answers every choice with a quick rule of thumb. Used inside simulations. */
export class HeuristicAgent implements Agent {
  async choose(g: Game, p: PlayerId, c: Choice): Promise<any> {
    switch (c.kind) {
      case 'yesno': return true;
      case 'option': return 0;
      case 'unit': return pickUnit(g, p, c.options, c.intent, !!c.optional);
      case 'units': {
        const picks = c.intent === 'own' ? c.options.filter((id) => g.unit(id)?.owner === p) : [];
        return picks.length >= c.min ? picks.slice(0, c.max) : c.options.slice(0, c.min);
      }
      case 'space': return pickSpace(p, c.options, c.intent);
      case 'cards': {
        const sorted = [...c.options].sort((a, b) => cardValue(g, a) - cardValue(g, b));
        if (c.intent === 'best' || c.intent === 'take') return sorted.reverse().slice(0, Math.max(c.min, c.max)).map((i) => i.iid);
        return sorted.slice(0, c.min).map((i) => i.iid);
      }
      case 'battleSpell': return quickBattleSpell(g, p, c.options);
    }
  }
}

function pickUnit(g: Game, p: PlayerId, options: number[], intent: string | undefined, optional: boolean): number | null {
  const us = options.map((id) => g.unit(id)!).filter(Boolean);
  const mine = us.filter((u) => u.owner === p);
  const foes = us.filter((u) => u.owner !== p);
  const byPow = (a: Unit, b: Unit) => seenPower(g, b, p) - seenPower(g, a, p);
  if (intent === 'harm') {
    if (foes.length) return foes.sort(byPow)[0].uid;
    if (optional) return null;
    return (mine.sort(byPow).reverse()[0] ?? us[0]).uid;
  }
  if (intent === 'sacrifice') return (mine.length ? mine : us).sort(byPow).reverse()[0].uid;
  if (intent === 'help' || intent === 'own') return (mine.length ? mine : us).sort(byPow)[0]?.uid ?? null;
  return us[0]?.uid ?? null;
}

function pickSpace(p: PlayerId, options: Pos[], intent?: string): Pos {
  if (intent === 'forward') {
    const score = (x: Pos) => (p === 0 ? -x.r : x.r) * 10 - Math.abs(x.c - 1);
    return [...options].sort((a, b) => score(b) - score(a))[0];
  }
  return [...options].sort((a, b) => Math.abs(a.c - 1) - Math.abs(b.c - 1))[0];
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

/** The bot used in real matches: heuristics everywhere, plus simulation for battle spells. */
export class BotAgent extends HeuristicAgent {
  async choose(g: Game, p: PlayerId, c: Choice): Promise<any> {
    if (c.kind === 'battleSpell') return bestBattleSpell(g, p, c.options);
    return super.choose(g, p, c);
  }
}

const H = new HeuristicAgent();
const simAgents: [Agent, Agent] = [H, H];

async function scoreBattle(g: Game, p: PlayerId, iid: number | null): Promise<number> {
  const sim = g.clone(simAgents);
  try {
    if (iid != null) await sim.castSpell(p, iid, {});
    if (sim.s.battle) await sim.resolveBattle();
  } catch (e) { if (!(e instanceof GameOver)) return -Infinity; }
  sim.s.battle = null;
  return evaluate(sim, p);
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

// ---------- turn planning ----------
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
  if (!g.canStillMove(p)) return [];
  const out: BotAction[] = [];
  for (const u of g.unitsOf(p)) {
    if (!g.canCommand(u)) continue;
    for (const dest of g.moveOptions(u)) out.push({ t: 'move', uid: u.uid, dest });
    if (g.commandAvailable(u)) out.push({ t: 'command', uid: u.uid });
  }
  return out;
}
function summonCandidates(g: Game, p: PlayerId): BotAction[] {
  if (!g.canStillSummon(p)) return [];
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
    case 'move': await g.advanceTo(p, 'move'); return g.moveAction(p, a.uid, a.dest);
    case 'command': await g.advanceTo(p, 'move'); return g.commandAction(p, a.uid);
    case 'summon': await g.advanceTo(p, 'summon'); return g.summonAction(p, a.iid, a.pos, a.faceDown);
  }
}

async function bestAction(g: Game, p: PlayerId, cands: BotAction[], threshold: number): Promise<BotAction | null> {
  if (!cands.length) return null;
  const base = evaluate(g, p);
  let best: BotAction | null = null;
  let bestScore = base + threshold;
  for (const a of cands) {
    const sim = g.clone(simAgents);
    let sc: number;
    try {
      await applyAction(sim, p, a);
      sc = evaluate(sim, p) + g.rand() * 0.01;
    } catch (e) {
      console.warn('bot sim failed', a, e);
      continue;
    }
    if (sc > bestScore) { bestScore = sc; best = a; }
  }
  return best;
}

/** Plays out the bot's whole turn. `pace` is the pause between visible actions in ms (0 for tests). */
export async function runBotTurn(g: Game, p: PlayerId, pace = 0) {
  const live = () => g.s.active === p && g.s.winner === null;
  for (let k = 0; k < 8 && live() && g.s.phase === 'cast'; k++) {
    const a = await bestAction(g, p, castCandidates(g, p), 1);
    if (!a) break;
    await applyAction(g, p, a);
    if (pace) await sleep(pace);
  }
  if (live()) {
    const a = await bestAction(g, p, moveCandidates(g, p), 0.5);
    if (a) { await applyAction(g, p, a); if (pace) await sleep(pace); }
  }
  if (live()) {
    const a = await bestAction(g, p, summonCandidates(g, p), -4);
    if (a) { await applyAction(g, p, a); if (pace) await sleep(pace); }
  }
  if (live()) await g.endTurnAction(p);
}
