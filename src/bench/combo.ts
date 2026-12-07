// Goldfish combo solver: how fast can a deck win against an opponent who never does anything?
//
// Each of our turns is searched exhaustively (every order of casts, every target, every move and summon, with repeated
// positions pruned) up to a node budget. If no line wins this turn, the best few end-of-turn positions (by the bot's
// evaluation) carry on to the next turn. Choices inside effects ("summon this from your hand?", "pick a husk") are made
// by the bot's rules of thumb, so the solver can miss a line that needs an odd choice: its turn counts are an upper bound.
import { BotAgent, HeuristicAgent, applyAction, evaluate, runBotTurn, type BotAction } from '../game/bot';
import { Game } from '../game/engine';
import type { Agent, Choice, PlayerId } from '../game/types';

const H = new HeuristicAgent();
const AGENTS: [Agent, Agent] = [H, H];

function key(g: Game): string {
  const s = g.s, me = s.players[s.active];
  const ids = (a: { cardId: string }[]) => a.map((i) => i.cardId).sort().join(',');
  return `${g.signature()}#${s.phase}${s.moved ? 1 : 0}${s.summoned ? 1 : 0}#${ids(me.hand)}#${ids(me.spells)}#${ids(me.souls)}#${me.tempSouls},${me.spellDiscount}`;
}

function actions(g: Game, p: PlayerId): BotAction[] {
  const out: BotAction[] = [];
  for (const iid of g.castable(p, false)) {
    const d = g.def(g.ownSpell(p, iid)!);
    const t = g.targetOptions(p, d);
    if (t) t.forEach((target, k) => out.push({ t: 'cast', iid, target: d.target?.kind === 'line' ? k : target }));
    else out.push({ t: 'cast', iid });
  }
  if (g.canMovePhase(p)) for (const u of g.unitsOf(p)) {
    if (!g.canCommand(u)) continue;
    for (const dest of g.moveOptions(u)) out.push({ t: 'move', uid: u.uid, dest });
    if (g.commandAvailable(u)) out.push({ t: 'command', uid: u.uid });
  }
  if (g.canSummonPhase(p)) {
    const seen = new Set<string>();
    for (const i of g.hand(p)) {
      if (seen.has(i.cardId)) continue;
      seen.add(i.cardId);
      for (const pos of g.summonSpaces(p, i)) out.push({ t: 'summon', iid: i.iid, pos, faceDown: false });
    }
  }
  return out;
}

/** Thrown by ScriptAgent when an effect asks a question its script doesn't answer yet. */
class NeedChoice extends Error { constructor(public c: Choice) { super('choice'); } }

/** Answers our questions from a script; the opponent's go to the bot's rules of thumb. Lets the search replay an action
 *  once per possible answer, so no line is missed because of a heuristic pick. */
class ScriptAgent implements Agent {
  pos = 0;
  constructor(public me: PlayerId, public script: unknown[]) {}
  async choose(g: Game, p: PlayerId, c: Choice) {
    if (p !== this.me) return H.choose(g, p, c);
    if (this.pos < this.script.length) return this.script[this.pos++];
    throw new NeedChoice(c);
  }
}

/** Every answer worth trying to a question (subsets are capped at 2 picks, plus the bot's own pick). */
async function answers(g: Game, p: PlayerId, c: Choice): Promise<unknown[]> {
  switch (c.kind) {
    case 'yesno': return [true, false];
    case 'option': return c.options.map((_, i) => i);
    case 'unit': return [...c.options, ...(c.optional ? [null] : [])];
    case 'space': return [...c.options];
    case 'battleSpell': return [null, ...c.options];
    case 'units': case 'cards': {
      const ids: unknown[] = c.kind === 'units' ? c.options : c.options.map((i) => i.iid);
      const out: unknown[][] = [];
      if (c.min === 0) out.push([]);
      if (c.min <= 1 && c.max >= 1) for (const x of ids) out.push([x]);
      if (c.min <= 2 && c.max >= 2) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push([ids[i], ids[j]]);
      out.push(await H.choose(g, p, c));
      return out.slice(0, 40);
    }
  }
}

/** Every position action a can lead to, one per combination of answers to the questions it raises. */
async function expand(s: Game, p: PlayerId, a: BotAction, limit = 64): Promise<Game[]> {
  const out: Game[] = [];
  const scripts: unknown[][] = [[]];
  while (scripts.length && out.length < limit) {
    const script = scripts.shift()!;
    const agents: [Agent, Agent] = p === 0 ? [new ScriptAgent(0, script), H] : [H, new ScriptAgent(1, script)];
    const next = s.clone(agents);
    try { await applyAction(next, p, a); } catch (e) {
      if (e instanceof NeedChoice) { for (const ans of await answers(next, p, e.c)) scripts.push([...script, ans]); }
      continue;
    }
    next.agents = AGENTS; // later actions get fresh scripts
    out.push(next);
  }
  return out;
}

interface TurnResult { win: boolean; won?: Game; ends: Game[]; nodes: number }
/** The last winning game found (for printing its log). */
export let lastWin: Game | null = null;

/** Searches player p's current turn. Returns whether some line wins, and the best positions to end the turn in. */
export async function searchTurn(g: Game, p: PlayerId, budget = 3000, keep = 3): Promise<TurnResult> {
  const seen = new Set<string>();
  const ends: { g: Game; score: number }[] = [];
  let nodes = 0, win = false;
  const visit = async (s: Game): Promise<void> => {
    if (win || nodes >= budget) return;
    nodes++;
    if (s.s.winner === p) { win = true; lastWin = s; return; }
    if (s.s.winner !== null) return;
    const k = key(s);
    if (seen.has(k)) return;
    seen.add(k);
    ends.push({ g: s, score: evaluate(s, p) });
    if (s.s.active !== p) return;
    for (const a of actions(s, p)) {
      for (const next of await expand(s, p, a)) {
        if (key(next) === k && next.s.winner === null) continue; // nothing happened
        await visit(next);
        if (win) return;
      }
    }
  };
  await visit(g);
  ends.sort((a, b) => b.score - a.score);
  const picked = ends.slice(0, keep);
  const rest = ends.slice(keep);
  for (let i = 0; i < keep && rest.length; i++) picked.push(rest.splice(Math.floor((i + 0.5) * rest.length / keep) % rest.length, 1)[0]);
  return { win, ends: picked.map((e) => e.g), nodes };
}

/** The first of our turns (1-based) on which the deck wins, or null within maxTurns. With no `opp` deck the opponent
 *  never does anything (a goldfish); with one, the bot plays it (one-ply), so blockers and removal get their say. */
export async function goldfish(deck: string[], seed: number, first: PlayerId, maxTurns = 3, budget = 3000, opp?: string[]): Promise<number | null> {
  const filler = opp ?? Array(20).fill('Ogre');
  let states = [Game.create({ decks: [deck, filler], names: ['Combo', 'Goldfish'], seed, first }, opp ? [H, new BotAgent()] : AGENTS)];
  for (const s of states) await s.startAction();
  // The goldfish's turn: it does nothing.
  const pass = async (s: Game) => {
    if (s.s.active !== 1 || s.s.winner !== null) return;
    if (opp) await runBotTurn(s, 1, 0, 1); else await s.endTurnAction(1);
  };
  for (const s of states) await pass(s);
  for (let turn = 1; turn <= maxTurns; turn++) {
    const next: Game[] = [];
    for (const s of states) {
      if (s.s.winner === 0) return turn;
      if (s.s.winner === 1) continue;
      // Turn 1 sets up the kill, and the evaluation can't see a setup coming: carry many more of its endings.
      const r = await searchTurn(s, 0, budget, turn === 1 ? 12 : 3);
      if (process.env.DEBUG) console.log(`seed ${seed} turn ${turn}: nodes ${r.nodes}${r.win ? ' WIN' : ''} hand ${s.hand(0).map((i) => i.cardId).join(',')} pool ${s.pl(0).spells.map((i) => i.cardId).join(',')}`);
      if (r.win) return turn;
      for (const e of r.ends) {
        const c = e.clone(AGENTS);
        if (c.s.active === 0 && c.s.winner === null) await c.endTurnAction(0);
        await pass(c);
        next.push(c);
      }
    }
    states = next.slice(0, turn === 1 ? 24 : 8);
  }
  return null;
}
