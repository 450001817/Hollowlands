import { useEffect, useRef, useState } from 'react';
import { lookFor, playerLook } from '../campaign/profile';
import { useCharacter } from './character';
import './match.css';
import { runBotTurn } from '../game/bot';
import { Game, other, samePos } from '../game/engine';
import { REGION_NAMES } from '../game/cards';
import type { Agent, BattleOutcome, BattleSide, CardDef, Choice, Fx, Inst, PlayerId, Pos, Unit } from '../game/types';
import { CardImg, KEYWORDS, keywordsIn } from './cardui';
import { RulesPanel } from './Rules';
import { sfx } from './sound';
import type { OnlineGame } from '../net/client';
import { useMusic, type MusicPlace } from './music';
import SPELL_FX from './spellFx.json';

/** Routes engine choices for the human player to the UI. */
export class HumanAgent implements Agent {
  choose(g: Game, p: PlayerId, c: Choice): Promise<any> {
    return new Promise((resolve) => { g.prompt = { p, choice: c, resolve }; g.emit(); });
  }
}

type Sel = { kind: 'unit'; uid: number } | { kind: 'hand'; iid: number } | null;
const PHASES = ['cast', 'move', 'summon', 'end'] as const;
/** The player turned off the warning about skipping past phases. */
const NO_SKIP_WARN_KEY = 'hollowlands.noSkipWarn';
const PHASE_LABEL: Record<string, string> = { cast: 'Cast', move: 'Move', summon: 'Summon', end: 'End' };

function useGameVersion(g: Game) {
  const [, set] = useState(0);
  useEffect(() => g.subscribe(() => set((v) => v + 1)), [g]);
}

/** How long each kind of visual event stays on screen. */
const FX_MS: Record<Fx['kind'], number> = { cast: 2400, flash: 1900, power: 1600, damage: 1300, battle: 2700, death: 1500, breach: 2200 };

/** Visual events that are currently showing; each one expires on its own timer. */
function useActiveFx(g: Game) {
  const [active, setActive] = useState<Fx[]>([]);
  const seen = useRef(g.fx.length ? g.fx[g.fx.length - 1].id : 0);
  useEffect(() => {
    const timers: number[] = [];
    const unsub = g.subscribe(() => {
      const fresh = g.fx.filter((f) => f.id > seen.current);
      if (!fresh.length) return;
      seen.current = fresh[fresh.length - 1].id;
      setActive((a) => [...a, ...fresh]);
      for (const f of fresh) timers.push(window.setTimeout(() => setActive((a) => a.filter((x) => x.id !== f.id)), FX_MS[f.kind]));
    });
    return () => { unsub(); timers.forEach(clearTimeout); };
  }, [g]);
  return active;
}

/** Flash messages ("Resummon: rises again…") queued so each gets its own moment on screen, none lost to the next. */
function useFlashQueue(g: Game) {
  const [queue, setQueue] = useState<Extract<Fx, { kind: 'flash' }>[]>([]);
  const seen = useRef(g.fx.length ? g.fx[g.fx.length - 1].id : 0);
  useEffect(() => g.subscribe(() => {
    const fresh = g.fx.filter((f): f is Extract<Fx, { kind: 'flash' }> => f.kind === 'flash' && f.id > seen.current);
    const last = g.fx[g.fx.length - 1];
    if (last) seen.current = Math.max(seen.current, last.id);
    if (fresh.length) setQueue((q) => [...q, ...fresh]);
  }), [g]);
  const head = queue[0];
  useEffect(() => {
    if (!head) return;
    const t = window.setTimeout(() => setQueue((q) => q.slice(1)), queue.length > 2 ? 1100 : 1700);
    return () => clearTimeout(t);
  }, [head, queue.length]);
  return head;
}

/**
 * The match's sounds: every visual event the engine emits has one (spells, Power changes, damage, battles, deaths,
 * flashes, Kill Zone breaches), and summons, moves and new turns are heard by watching the board change.
 */
function useMatchSounds(g: Game) {
  const seen = useRef(g.fx.length ? g.fx[g.fx.length - 1].id : 0);
  const board = useRef(new Map(g.s.units.map((u) => [u.uid, `${u.pos.r},${u.pos.c}`])));
  const turn = useRef(`${g.s.turn}-${g.s.active}`);
  useEffect(() => g.subscribe(() => {
    for (const f of g.fx.filter((x) => x.id > seen.current)) {
      seen.current = f.id;
      switch (f.kind) {
        case 'cast': sfx('cast'); break;
        case 'power': sfx(f.delta > 0 ? 'powerUp' : 'powerDown'); break;
        case 'damage': sfx('hit'); break;
        case 'flash': sfx('flash'); break;
        case 'breach': sfx('breach'); break;
        case 'death': sfx(f.drowned ? 'drown' : 'death'); break;
        case 'battle':
          if (f.stage === 'start') sfx('battle');
          else { sfx('clash'); if (f.outcome && f.outcome !== 'ended') window.setTimeout(() => sfx('death'), 420); }
          break;
      }
    }
    // Summons (a new husk) and moves (a husk in a new place).
    const now = new Map(g.s.units.map((u) => [u.uid, `${u.pos.r},${u.pos.c}`]));
    let summoned = false, moved = false;
    for (const [uid, pos] of now) { const was = board.current.get(uid); if (was === undefined) summoned = true; else if (was !== pos) moved = true; }
    board.current = now;
    if (summoned) sfx('summon'); else if (moved) sfx('move');
    const t = `${g.s.turn}-${g.s.active}`;
    if (t !== turn.current) { turn.current = t; if (g.s.winner === null) sfx('turn'); }
  }), [g]);
}

/** Which side has been broken by a husk crossing into its Kill Zone (its sprite shatters). */
function useBreach(g: Game) {
  const [broken, setBroken] = useState<PlayerId | null>(null);
  useEffect(() => g.subscribe(() => {
    const b = [...g.fx].reverse().find((f): f is Extract<Fx, { kind: 'breach' }> => f.kind === 'breach');
    if (b && g.s.winner === b.p) setBroken(other(b.p));
  }), [g]);
  return broken;
}

/** The scene behind the board: the region being fought in, or the Acropolis at night for duels. */
function battleBackdrop(seed: number) {
  const theme = typeof document !== 'undefined' ? document.body.dataset.theme : undefined;
  return theme ? `regions/${theme}/s${(seed >>> 0) % 15}.png` : 'front/landing.png';
}

/**
 * `onRematch` omitted = the match is part of a bigger game: the end screen offers only "Continue".
 * `duelists`: the sprites in the two side panels (your Soul Mage, and the husk or mage you face).
 * `spectating`: watching another player's match (online): nothing can be done, and both hands stay hidden.
 */
export function Match({ game: g, onExit, onRematch, title, duelists, musicPlace = 'Acropolis', spectating = false }: { game: Game; onExit: () => void; onRematch?: () => void; title?: string; duelists?: { left?: string; right?: string }; musicPlace?: MusicPlace; spectating?: boolean }) {
  // The battle theme, derived from the theme of the place it's fought in.
  useMusic('battle', musicPlace);
  useGameVersion(g);
  const fx = useActiveFx(g);
  const flash = useFlashQueue(g);
  useMatchSounds(g);
  if (import.meta.env.DEV) (window as unknown as { __match: Game }).__match = g;
  const broken = useBreach(g);
  const casts = fx.filter((f): f is Extract<Fx, { kind: 'cast' }> => f.kind === 'cast');
  const lastCast = casts[casts.length - 1];
  const targeted = new Set(casts.flatMap((c) => c.targets));
  const s = g.s;
  const prompt = g.prompt?.p === 0 ? g.prompt.choice : null;
  const [sel, setSel] = useState<Sel>(null);
  const [faceDown, setFaceDown] = useState(true);
  const [hover, setHover] = useState<CardDef | null>(null);
  // The preview shows only while the pointer is really over a card or husk. Cards can vanish from under the cursor
  // (played, killed, moved) without a mouseleave, so re-check on every pointer move and every change to the game.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  /** The card (by id) under the pointer right now, if any: hand cards and visible husks carry data-card. */
  const cardUnder = (el: Element | null) => (el?.closest('[data-card]') as HTMLElement | null)?.dataset.card;
  const recheckHover = () => {
    const p = pointer.current;
    const id = cardUnder(p ? document.elementFromPoint(p.x, p.y) : null);
    setHover((h) => (id ? (h?.id === id ? h : g.def(id)) : null));
  };
  useEffect(() => g.subscribe(() => requestAnimationFrame(recheckHover)), [g]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const leave = () => { pointer.current = null; setHover(null); };
    document.addEventListener('mouseleave', leave);
    window.addEventListener('blur', leave);
    return () => { document.removeEventListener('mouseleave', leave); window.removeEventListener('blur', leave); };
  }, []);
  const [picked, setPicked] = useState<number[]>([]);
  // The pile being looked at: read live from the game, so it changes as cards come and go while it is open.
  const [pile, setPile] = useState<PileRef | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  // Moving ends the Cast phase, and summoning ends both Cast and Move: warn before an action gives up one still usable.
  const [skipWarn, setSkipWarn] = useState<{ text: string; go: () => void } | null>(null);
  const [noWarn, setNoWarn] = useState(() => localStorage.getItem(NO_SKIP_WARN_KEY) === '1');
  const guarded = (kind: 'move' | 'summon', go: () => void) => {
    const lose: string[] = [];
    if (s.phase === 'cast' && g.castable(0, false).length) lose.push('cast your spells');
    if (kind === 'summon' && g.canMovePhase(0) && g.movableUnits(0).length) lose.push('move a husk');
    if (!lose.length || noWarn) { go(); return; }
    setSkipWarn({ text: `${kind === 'move' ? 'Moving' : 'Summoning'} now ends your chance to ${lose.join(' or ')} this turn.`, go });
  };
  // Offering a draw: confirm, then the opponent answers. One offer per turn.
  const [drawAsk, setDrawAsk] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [drawReply, setDrawReply] = useState<{ accept: boolean; reason: string } | null>(null);
  const [offeredTurn, setOfferedTurn] = useState(-1);
  // When did the match last change? A match that has stopped moving (a soft lock) is always drawn.
  const lastChange = useRef(Date.now());
  useEffect(() => g.subscribe(() => { lastChange.current = Date.now(); }), [g]);
  // Online, the opponent is a real player: offers go to them, and theirs come here.
  const online = (g as Partial<OnlineGame>).online ? (g as OnlineGame) : null;
  const offerDraw = () => {
    setDrawAsk(false);
    setOfferedTurn(g.s.turn);
    if (online) { online.offerDraw(); return; }
    // Frozen: the game is in the middle of an action (not waiting on you) and nothing has changed for a while.
    const frozen = g.busy && !g.prompt && Date.now() - lastChange.current > 8000;
    const reply = g.botAcceptsDraw(1, frozen);
    setDrawReply(reply);
    if (reply.accept) g.agreeDraw();
  };
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31));
  const botRunning = useRef(false);
  // Default duelists (a plain duel against the bot): your Soul Mage against a stranger.
  const myLook = useCharacter(playerLook());
  const theirLook = useCharacter(lookFor(seed));
  const left = duelists?.left || myLook, right = duelists?.right || theirLook;
  const rightIsMage = !duelists?.right || duelists.right.startsWith('data:');
  // The result waits for the shatter to play out.
  const [showEnd, setShowEnd] = useState(false);
  useEffect(() => { if (showEnd && !spectating) sfx(s.winner === 0 ? 'victory' : s.winner === 1 ? 'defeat' : 'draw'); }, [showEnd]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (s.winner === null) { setShowEnd(false); return; }
    const t = window.setTimeout(() => setShowEnd(true), broken !== null ? 1900 : 300);
    return () => clearTimeout(t);
  }, [s.winner, broken]);

  const myTurn = !spectating && s.active === 0 && s.winner === null;
  const idle = myTurn && !g.busy && !prompt;

  // Drive the bot whenever it's its turn and nothing is in flight.
  useEffect(() => {
    if (online || s.active !== 1 || g.busy || s.winner !== null || botRunning.current) return;
    let fired = false;
    const t = setTimeout(() => {
      fired = true;
      botRunning.current = true;
      runBotTurn(g, 1, 1200).catch((e) => console.error(e)).finally(() => { botRunning.current = false; g.emit(); });
    }, 500);
    return () => { if (!fired) clearTimeout(t); };
  });

  useEffect(() => { setSel(null); }, [s.turn, s.phase]);
  // Keyboard: E ends your turn, N skips to the next phase, Esc cancels a selection (only when nothing awaits an answer).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') { setSel(null); return; }
      if (!(myTurn && !g.busy && !g.prompt) || document.querySelector('.modal-backdrop')) return;
      const k = e.key.toLowerCase();
      if (k === 'e') { setSel(null); void g.endTurnAction(0); }
      else if (k === 'n' && s.phase !== 'end') { setSel(null); void g.advancePhase(0); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  useEffect(() => { setPicked([]); }, [g.prompt]);

  // ----- derived highlights -----
  const selUnit = sel?.kind === 'unit' ? g.unit(sel.uid) : undefined;
  const selHand = sel?.kind === 'hand' ? g.hand(0).find((i) => i.iid === sel.iid) : undefined;
  let targetSpaces: Pos[] = [];
  let targetUnits: number[] = [];
  if (prompt?.kind === 'space') targetSpaces = prompt.options;
  else if (prompt?.kind === 'unit' || prompt?.kind === 'units') targetUnits = prompt.options;
  else if (idle && selUnit) targetSpaces = g.moveOptions(selUnit);
  else if (idle && selHand) targetSpaces = g.summonSpaces(0, selHand);
  const isTargetSpace = (x: Pos) => targetSpaces.some((t) => samePos(t, x));

  const movable = idle && g.canMovePhase(0) ? g.movableUnits(0).map((u) => u.uid) : [];

  // ----- interactions -----
  const clickSpace = (x: Pos) => {
    const u = g.unitAt(x);
    if (prompt) {
      if (prompt.kind === 'space' && isTargetSpace(x)) g.answer(x);
      else if (u && prompt.kind === 'unit' && prompt.options.includes(u.uid)) g.answer(u.uid);
      else if (u && prompt.kind === 'units' && prompt.options.includes(u.uid)) setPicked((p) => (p.includes(u.uid) ? p.filter((y) => y !== u.uid) : p.length < prompt.max ? [...p, u.uid] : p));
      return;
    }
    if (!idle) return;
    if (selUnit && isTargetSpace(x)) { const uid = selUnit.uid; setSel(null); guarded('move', () => void g.moveAction(0, uid, x)); return; }
    if (selHand && isTargetSpace(x)) { const iid = selHand.iid, fd = faceDown; setSel(null); guarded('summon', () => void g.summonAction(0, iid, x, fd)); return; }
    if (u && movable.includes(u.uid)) { if (!(sel?.kind === 'unit' && sel.uid === u.uid)) sfx('select'); setSel(sel?.kind === 'unit' && sel.uid === u.uid ? null : { kind: 'unit', uid: u.uid }); return; }
    setSel(null);
  };
  const clickHand = (i: Inst) => {
    if (prompt?.kind === 'battleSpell') { if (prompt.options.includes(i.iid)) g.answer(i.iid); return; }
    if (!idle) return;
    const d = g.def(i);
    if (d.type === 'spell') {
      if (g.canCastNow(0, i.iid, false)) { setSel(null); void g.castAction(0, i.iid); }
      return;
    }
    if (g.canSummonPhase(0) && g.summonSpaces(0, i).length) { if (!(sel?.kind === 'hand' && sel.iid === i.iid)) sfx('select'); setSel(sel?.kind === 'hand' && sel.iid === i.iid ? null : { kind: 'hand', iid: i.iid }); }
  };
  const handState = (i: Inst): string => {
    const d = g.def(i);
    if (prompt?.kind === 'battleSpell') return prompt.options.includes(i.iid) ? 'playable' : 'dim';
    if (!idle) return '';
    if (d.type === 'spell') return g.canCastNow(0, i.iid, false) ? 'playable' : 'dim';
    return g.canSummonPhase(0) && g.summonSpaces(0, i).length ? 'playable' : 'dim';
  };

  const showUnit = (u: Unit) => setHover(u.faceDown && u.owner !== 0 ? null : g.topDef(u));

  // ----- render helpers -----
  const b = s.battle;
  const renderCell = (x: Pos) => {
    const u = g.unitAt(x);
    const target = isTargetSpace(x) || (!!u && targetUnits.includes(u.uid));
    const picking = !!u && picked.includes(u.uid);
    const attacker = b && u && b.attacker === u.uid;
    const defender = b && u && b.defender === u.uid;
    const back = x.r === 2 ? 'my-back' : x.r === 0 ? 'their-back' : '';
    return (
      <div key={`${x.r}-${x.c}`}
        className={`cell floor-${(x.r * 2 + x.c) % 3} ${back} ${target ? 'target' : ''} ${picking ? 'picked' : ''} ${u && movable.includes(u.uid) ? 'movable' : ''} ${selUnit && u === selUnit ? 'selected' : ''} ${attacker ? 'attacker' : ''} ${defender ? 'defender' : ''}`}
        onClick={() => clickSpace(x)}
        onMouseEnter={() => (u ? showUnit(u) : setHover(null))} onMouseLeave={() => setHover(null)}>
        {u && <UnitTile g={g} u={u} />}
        {u && targeted.has(u.uid) && <span className="fx-reticle" />}
        {u && casts.filter((c) => c.targets.includes(u.uid)).map((c) => <SpellFx key={c.id} id={c.cardId} p={c.p} />)}
        {u && <Pops fx={fx} uid={u.uid} />}
        {fx.filter((f): f is Extract<Fx, { kind: 'death' }> => f.kind === 'death' && samePos(f.pos, x)).map((f) => (
          <DeathFx key={f.id} card={g.def(f.cardId)} drowned={f.drowned} />
        ))}
      </div>
    );
  };
  /** A Kill Zone: the rank past the enemy's back row (right, by their panel: where you score) or past yours (left). */
  const gate = (r: number, mine: boolean) => (
    <div className={`gate ${mine ? 'gate-mine' : 'gate-theirs'}`} title={mine ? 'Cross here to win' : 'The enemy wins by crossing here'}>
      {[0, 1, 2].map((c) => (
        <div key={c} className={`gate-cell ${isTargetSpace({ r, c }) ? 'target' : ''}`} onClick={() => clickSpace({ r, c })}>
          <span className="gate-chevrons">{mine ? '▶' : '◀'}</span>
          {fx.some((f) => f.kind === 'breach' && f.col === c && (f.p === 0) === mine) && <span className="gate-burst" />}
        </div>
      ))}
    </div>
  );

  const me = s.players[0];
  const winner = s.winner;
  const phaseIdx = PHASES.indexOf(s.phase as (typeof PHASES)[number]);

  return (
    <div className="match duel-ui" onPointerMove={(e) => { pointer.current = { x: e.clientX, y: e.clientY }; if (hover && hover.id !== cardUnder(e.target as Element)) recheckHover(); }}>
      <img className="duel-bg" src={battleBackdrop(seed)} alt="" />
      <div className="duel-vignette" />

      <DuelistPanel g={g} p={0} sprite={left} broken={broken === 0} onPile={setPile} faceLeft={false} />

      <div className="duel-center">
        <div className="duel-top">
          <div className="duel-left-btns">
            <button className="btn small ghost" onClick={() => (winner !== null || spectating ? onExit() : setConfirmLeave(true))}>{spectating ? 'Stop watching' : 'Leave'}</button>
            <button className="btn small ghost" title="How to play" onClick={() => setShowRules(true)}>?</button>
            {winner === null && !spectating && <button className="btn small ghost" disabled={offeredTurn === s.turn || online?.drawOffer === 'sent'} title={online?.drawOffer === 'sent' ? 'Waiting for your opponent to answer' : offeredTurn === s.turn ? 'You can offer again next turn' : 'Offer your opponent a draw'} onClick={() => setDrawAsk(true)}>{online?.drawOffer === 'sent' ? 'Draw offered…' : 'Draw'}</button>}
          </div>
          {title && <span className="duel-title">{title}</span>}
          {s.arena && <span className={`arena-note region-${s.arena}`} title={`Husks from ${REGION_NAMES[s.arena]} fight here at +${Game.HOME_BONUS} Power`}>✦ Home ground: {REGION_NAMES[s.arena].replace('The ', '')} husks +{Game.HOME_BONUS}</span>}
          <div className={`turn-pill ${myTurn ? 'mine' : 'theirs'}`}>
            {winner !== null ? 'Match over' : myTurn ? 'Your turn' : `${s.players[spectating ? s.active : 1].name}'s turn`}
            {myTurn && <span className="phase-dots">{PHASES.map((ph, k) => <i key={ph} className={k === phaseIdx ? 'on' : k < phaseIdx ? 'done' : ''} title={PHASE_LABEL[ph]}>{PHASE_LABEL[ph]}</i>)}</span>}
          </div>
        </div>

        <div className="duel-prompt-slot">
          {prompt ? <PromptBox g={g} c={prompt} picked={picked} setPicked={setPicked} />
            : <p className="duel-hint">{hintText(g, prompt, idle, selUnit, selHand)}</p>}
        </div>

        <div className="board-wrap">
          {lastCast && (
            <div key={lastCast.id} className={`cast-show ${lastCast.p === 0 ? 'mine' : 'theirs'}`}>
              <CardImg card={g.def(lastCast.cardId)} />
            </div>
          )}
          <BattleStage g={g} fx={fx} />
          {/* Spells that touch no husk (draws, summons, the tide) play big over the middle of the board. */}
          {casts.filter((c) => !c.targets.length).map((c) => (
            <div key={c.id} className="spell-fx-field"><SpellFx id={c.cardId} p={c.p} /></div>
          ))}
          {flash && (
            <div key={flash.id} className="fx-flash">
              <div className="fx-flash-title">{flash.title}</div>
              <div className="fx-flash-text">{flash.text}</div>
            </div>
          )}
          <div className={`plateau ${b ? 'in-battle' : ''}`}>
            {/* Sideways: your back row (r=2) is on the left by your panel, the enemy's (r=0) on the right; lanes run across. */}
            {gate(3, false)}
            <div className="board">
              {[2, 1, 0].map((r) => <div key={r} className="board-row">{[0, 1, 2].map((c) => renderCell({ r, c }))}</div>)}
            </div>
            {gate(-1, true)}
          </div>
        </div>

        <div className="duel-bottom">
          <div className="hand-zones">
            {[{ label: 'Hand', cards: me.hand, cls: 'hand' }, { label: 'Spell Pool', cards: me.spells, cls: 'hand pool' },
              // Mist Fae: spells in Purgatory can be cast too (they're Drowned afterwards).
              ...(g.activeUnits().some((u) => u.owner === 0 && g.topDef(u).castFromPurgatory) ? [{ label: 'Purgatory', cards: g.purgatorySpells(0), cls: 'hand pool' }] : []),
            ].filter((z) => z.label === 'Hand' || z.cards.length).map((z) => (
              <div key={z.label} className={z.cls} title={z.label}>
                {z.cards.map((i, k) => {
                  const d = g.def(i);
                  // A gentle fan: cards tilt and drop a little towards the ends of the hand.
                  const off = k - (z.cards.length - 1) / 2;
                  const fan = z.label === 'Hand' ? { '--tilt': `${off * 2.5}deg`, '--drop': `${Math.abs(off) * Math.abs(off) * 0.9}px` } as React.CSSProperties : undefined;
                  return (
                    <div key={i.iid} data-card={d.id} style={fan} className={`hand-card ${handState(i)} ${selHand === i ? 'selected' : ''}`} onClick={() => clickHand(i)} onMouseEnter={() => { setHover(d); sfx('cardHover'); }} onMouseLeave={() => setHover(null)}>
                      <CardImg card={d} />
                      {d.type === 'spell' && <span className="hand-cost" title="Cost after discounts">{g.spellCost(0, d)}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="duel-actions">
            {idle && selHand && g.def(selHand).kw?.stealth && (
              <label className="check"><input type="checkbox" checked={faceDown} onChange={(e) => setFaceDown(e.target.checked)} /> Face-down</label>
            )}
            {idle && selUnit && g.commandAvailable(selUnit) && (
              <button className="btn" onClick={() => { const uid = selUnit.uid; setSel(null); guarded('move', () => void g.commandAction(0, uid)); }} title={g.topDef(selUnit).command!.text}>Command</button>
            )}
            {idle && s.phase !== 'end' && <button className="btn ghost" title="Next phase (N)" onClick={() => { setSel(null); void g.advancePhase(0); }}>{PHASE_LABEL[PHASES[phaseIdx + 1]]} ▸</button>}
            {idle && <button className="btn primary" title="End your turn (E)" onClick={() => { setSel(null); void g.endTurnAction(0); }}>End turn</button>}
          </div>
        </div>
      </div>

      <DuelistPanel g={g} p={1} sprite={right} broken={broken === 1} onPile={setPile} faceLeft={rightIsMage} />

      {hover && (
        <div className="card-peek">
          <CardImg card={hover} />
          {keywordsIn(hover).length > 0 && (
            <dl className="peek-kws">{keywordsIn(hover).map((k) => <div key={k}><dt>{k}</dt><dd>{KEYWORDS[k]}</dd></div>)}</dl>
          )}
        </div>
      )}
      {prompt?.kind === 'cards' && <CardsPrompt g={g} c={prompt} />}
      {pile && <PileModal g={g} title={`${g.s.players[pile.p].name}: ${pile.zone === 'purgatory' ? 'Purgatory' : 'Lingering Souls'}`} cards={g.s.players[pile.p][pile.zone]} souls={pile.zone === 'souls'} onClose={() => setPile(null)} />}
      {showRules && (
        <div className="modal-backdrop" onClick={() => setShowRules(false)}>
          <div className="modal rules-modal" onClick={(e) => e.stopPropagation()}>
            <RulesPanel />
            <div className="setup-actions"><button className="btn primary" onClick={() => setShowRules(false)}>Back to the match</button></div>
          </div>
        </div>
      )}
      {drawAsk && winner === null && (
        <div className="modal-backdrop" onClick={() => setDrawAsk(false)}>
          <div className="modal end-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Offer a draw?</h2>
            <p>{online ? `${s.players[1].name} decides.` : `${s.players[1].name} decides. It always accepts if the game is going round in circles.`}</p>
            <div className="setup-actions">
              <button className="btn primary" onClick={offerDraw}>Offer a draw</button>
              <button className="btn ghost" onClick={() => setDrawAsk(false)}>Keep playing</button>
            </div>
          </div>
        </div>
      )}
      {online?.drawOffer === 'received' && winner === null && (
        <div className="modal-backdrop">
          <div className="modal end-modal">
            <h2>{s.players[1].name} offers a draw</h2>
            <p>Accept, and the match ends with no winner.</p>
            <div className="setup-actions">
              <button className="btn primary" onClick={() => online.answerDraw(true)}>Accept the draw</button>
              <button className="btn ghost" onClick={() => online.answerDraw(false)}>Play on</button>
            </div>
          </div>
        </div>
      )}
      {online?.oppAway !== undefined && winner === null && (
        <div className="online-away">{s.players[1].name} lost their connection: {online.oppAway}s to return before forfeiting.</div>
      )}
      {drawReply && !drawReply.accept && winner === null && (
        <div className="modal-backdrop" onClick={() => setDrawReply(null)}>
          <div className="modal end-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Draw declined</h2>
            <p>{s.players[1].name} plays on: {drawReply.reason}. You can offer again next turn.</p>
            <div className="setup-actions"><button className="btn primary" onClick={() => setDrawReply(null)}>Keep playing</button></div>
          </div>
        </div>
      )}
      {skipWarn && idle && (
        <div className="modal-backdrop" onClick={() => setSkipWarn(null)}>
          <div className="modal end-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Skip ahead?</h2>
            <p>{skipWarn.text}</p>
            <label className="check"><input type="checkbox" checked={noWarn} onChange={(e) => { setNoWarn(e.target.checked); localStorage.setItem(NO_SKIP_WARN_KEY, e.target.checked ? '1' : '0'); }} /> Don't warn me again</label>
            <div className="setup-actions">
              <button className="btn primary" onClick={() => { const go = skipWarn.go; setSkipWarn(null); go(); }}>Go ahead</button>
              <button className="btn ghost" onClick={() => setSkipWarn(null)}>Go back</button>
            </div>
          </div>
        </div>
      )}
      {confirmLeave && winner === null && (
        <div className="modal-backdrop" onClick={() => setConfirmLeave(false)}>
          <div className="modal end-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Concede the match?</h2>
            <p>{onRematch ? 'The bot will be awarded the win.' : 'Leaving counts as a loss.'}</p>
            <div className="setup-actions">
              <button className="btn danger" onClick={() => { g.concede(0); onExit(); }}>Concede and leave</button>
              <button className="btn ghost" onClick={() => setConfirmLeave(false)}>Keep playing</button>
            </div>
          </div>
        </div>
      )}
      {winner !== null && showEnd && spectating && (
        <div className="modal-backdrop">
          <div className="modal end-modal">
            <h1>{winner === 'draw' ? 'Stalemate' : `${s.players[winner].name} wins`}</h1>
            <p>{winner === 'draw' ? 'Neither soul could claim the Plateau.' : `${s.players[winner === 0 ? 1 : 0].name} is banished from the Plateau.`}</p>
            <div className="setup-actions"><button className="btn primary" onClick={onExit}>Back to the game</button></div>
          </div>
        </div>
      )}
      {winner !== null && showEnd && !spectating && (
        <div className="modal-backdrop">
          <div className="modal end-modal">
            <h1>{winner === 0 ? 'Victory' : winner === 1 ? 'Defeat' : 'Stalemate'}</h1>
            <p>{winner === 0 ? 'You alone remain atop the Highest Plateau.' : winner === 1 ? 'Your essence is banished from the Acropolis.' : drawReply?.accept ? `A draw, agreed: ${drawReply.reason}.` : 'Neither soul could claim the Plateau.'}</p>
            <div className="setup-actions">
              {onRematch ? (<>
                <button className="btn primary" onClick={onRematch}>Rematch</button>
                <button className="btn ghost" onClick={onExit}>Back to setup</button>
              </>) : <button className="btn primary" onClick={onExit}>Continue</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** One short line of guidance; the board's highlights say the rest. */
function hintText(g: Game, prompt: Choice | null, idle: boolean, selUnit?: Unit, selHand?: Inst) {
  if (prompt) return '';
  const s = g.s;
  if (s.winner !== null) return '';
  if (s.active !== 0) return '';
  if (!idle) return '';
  if (selUnit) return `Move ${g.topDef(selUnit).name}`;
  if (selHand) return `Summon ${g.def(selHand).name} to your back row`;
  if (s.phase === 'cast' && g.castable(0, false).length) return 'Cast a glowing spell';
  if (g.canMovePhase(0) && g.movableUnits(0).length) return 'Move a husk';
  if (g.canSummonPhase(0)) return 'Summon a husk';
  return '';
}

/**
 * A sprite scaled to fit its box by a whole-number factor (so every pixel stays square and crisp), standing on the
 * bottom edge. When `broken`, it shatters into flying shards.
 */
function PixelSprite({ src, flip, broken }: { src: string; flip: boolean; broken: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [nat, setNat] = useState<[number, number] | null>(null);
  const [room, setRoom] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const img = new Image();
    img.onload = () => setNat([img.naturalWidth, img.naturalHeight]);
    img.src = src;
  }, [src]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom([e.contentRect.width, e.contentRect.height]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  let w = 0, h = 0;
  if (nat && room[0] && room[1]) {
    const fit = Math.min(room[0] / nat[0], room[1] / nat[1]);
    // Fill the space; large scales keep pixels close enough to square that they still read as crisp pixel art.
    const k = fit * 0.96;
    w = Math.round(nat[0] * k); h = Math.round(nat[1] * k);
  }
  return (
    <div ref={box} className="dp-sprite-box">
      {w > 0 && (broken
        ? <div className="dp-sprite shattered" style={{ width: w, height: h }}>
          {SHARDS.map((sh, i) => (
            <div key={i} className="dp-shard" style={{ backgroundImage: `url(${src})`, clipPath: `polygon(${sh.poly})`, '--tx': `${sh.tx * 1.6}px`, '--ty': `${sh.ty * 1.2}px`, '--rot': `${sh.rot * 1.5}deg`, '--flip': flip ? -1 : 1 } as React.CSSProperties} />
          ))}
        </div>
        : <img className={`dp-sprite${flip ? ' flip' : ''}`} src={src} alt="" draggable={false} style={{ width: w, height: h }} />)}
    </div>
  );
}

/** A duelist's side of the board: their sprite on a plinth, and what they hold. */
function DuelistPanel({ g, p, sprite, broken, onPile, faceLeft }: { g: Game; p: PlayerId; sprite?: string; broken: boolean; onPile: (x: PileRef) => void; faceLeft: boolean }) {
  const pl = g.s.players[p];
  const active = g.s.active === p && g.s.winner === null;
  const souls = g.availableSouls(p);
  return (
    <div className={`duelist-col ${p === 0 ? 'me' : 'them'}`}>
    <aside className={`duelist-panel ${p === 0 ? 'me' : 'them'} ${active ? 'active' : ''}`}>
      <div className="dp-name">{pl.name}</div>
      <div className="dp-stage">
        <div className="dp-glow" />
        {sprite && <PixelSprite src={sprite} flip={faceLeft} broken={broken} />}
        <div className="dp-plinth" />
      </div>
      <div className="dp-stats">
        <div className="dp-stat" title="Cards in hand"><b>{pl.hand.length}</b><small>Hand</small></div>
        <div className="dp-stat" title="Spell Pool: spells kept from earlier turns"><b>{pl.spells.length}</b><small>Spells</small></div>
        <div className="dp-stat" title="Cards left in the deck"><b>{pl.deck.length}</b><small>Deck</small></div>
      </div>
      {p === 1 && pl.hand.length > 0 && <div className="dp-hand">{pl.hand.map((i) => <img key={i.iid} src="cards/CardBack.png?v=2" alt="" />)}</div>}
      {pl.spellDiscount > 0 && <div className="dp-note">Next spell −{pl.spellDiscount}</div>}
    </aside>
    {/* Lingering Souls: what they can spend on spells, big enough to read at a glance. Click to see them. */}
    <button className="souls-tracker" title="Lingering Souls: spend them to cast spells" onClick={() => onPile({ p, zone: 'souls' })}>
      <span className="st-gem" aria-hidden />
      <span className="st-count">{souls}</span>
      <span className="st-label">Soul{souls === 1 ? '' : 's'}{pl.tempSouls ? <small> (+{pl.tempSouls} this turn)</small> : null}</span>
      <span className="st-pips" aria-hidden>{Array.from({ length: Math.min(souls, 12) }, (_, k) => <i key={k} />)}{souls > 12 && <em>+{souls - 12}</em>}</span>
    </button>
    <button className="purg-btn" title="See every card in this Purgatory" onClick={() => onPile({ p, zone: 'purgatory' })}>
      <span className="purg-label">Purgatory</span><b className="purg-count">{pl.purgatory.length}</b><span className="purg-view">View</span>
    </button>
    </div>
  );
}

/** Rising +N / -N / damage numbers for one creature. */
function Pops({ fx, uid }: { fx: Fx[]; uid: number }) {
  return (
    <>
      {fx.filter((f) => (f.kind === 'power' || f.kind === 'damage') && f.uid === uid).map((f, k) => (
        f.kind === 'power'
          ? <span key={f.id} className={`fx-pop ${f.delta > 0 ? 'up' : 'down'}`} style={{ marginTop: -k * 22 }}>{f.delta > 0 ? '+' : ''}{f.delta}{f.label && <small>{f.label}</small>}</span>
          : f.kind === 'damage' ? <span key={f.id} className="fx-pop dmg" style={{ marginTop: -k * 22 }}>✸{f.amount}<small>damage</small></span> : null
      ))}
    </>
  );
}

/**
 * A spell's cast animation (public/fx/<id>.png, a horizontal strip made by scripts/build-spell-fx.mjs), played once
 * over whatever it hit. Sizes come from the --fx-px CSS variable (one effect pixel) set by the place it plays in, so
 * it scales with the board. The effect's anchor (its hit point, or the ground under it) lands on the spot's centre,
 * or low in the spot for effects that rise from the ground.
 */
function SpellFx({ id, p }: { id: string; p: PlayerId }) {
  const m = (SPELL_FX as Record<string, SpellFxMeta>)[id];
  if (!m) return null;
  const grounded = m.ay / m.h > 0.6;
  const style = {
    '--w': m.w, '--h': m.h, '--n': m.n, '--ax': m.ax, '--ay': m.ay,
    '--frames-ms': `${m.n * m.ms}ms`,
    top: grounded ? '72%' : '50%',
    backgroundImage: `url(${import.meta.env.BASE_URL}fx/${id}.png)`,
    // Fevor sends husks forward, and forward runs sideways on this board: toward the enemy's side.
    ...(SPELL_FX_FORWARD.has(id) ? { rotate: p === 0 ? '90deg' : '-90deg' } : {}),
    // Effects drawn rushing rightward (toward the enemy for you) are mirrored when the enemy casts them.
    ...(SPELL_FX_RIGHTWARD.has(id) && p === 1 ? { scale: '-1 1' } : {}),
  } as React.CSSProperties;
  return <span className={`spell-fx ${m.loop ? 'loop' : ''}`} style={style} aria-hidden />;
}
type SpellFxMeta = { w: number; h: number; n: number; ms: number; ax: number; ay: number; loop?: boolean };
/** Effects that point the way the caster's husks advance. */
const SPELL_FX_FORWARD = new Set(['Fevor']);
const SPELL_FX_RIGHTWARD = new Set(['TidalWave']);

/** Pieces the losing card breaks into: clip-path polygon plus where each piece flies. */
const SHARDS = [
  { poly: '0 0, 55% 0, 40% 35%, 0 45%', tx: -40, ty: -70, rot: -28 },
  { poly: '55% 0, 100% 0, 100% 40%, 40% 35%', tx: 30, ty: -90, rot: 34 },
  { poly: '0 45%, 40% 35%, 52% 64%, 0 76%', tx: -60, ty: 10, rot: -46 },
  { poly: '40% 35%, 100% 40%, 100% 70%, 52% 64%', tx: 40, ty: 20, rot: 40 },
  { poly: '0 76%, 52% 64%, 44% 100%, 0 100%', tx: -30, ty: 120, rot: -22 },
  { poly: '52% 64%, 100% 70%, 100% 100%, 44% 100%', tx: 50, ty: 130, rot: 26 },
];

/** A creature dying on the board: its art shatters in place (or sinks away if it was Drowned). */
function DeathFx({ card, drowned }: { card: CardDef; drowned: boolean }) {
  if (drowned) return <div className="death-fx sink" style={{ backgroundImage: `url(${card.img})` }} />;
  return (
    <div className="death-fx">
      {SHARDS.map((sh, i) => (
        <div key={i} className="death-shard" style={{ backgroundImage: `url(${card.img})`, clipPath: `polygon(${sh.poly})`, '--tx': `${sh.tx * 0.6}px`, '--ty': `${sh.ty * 0.5}px`, '--rot': `${sh.rot}deg` } as React.CSSProperties} />
      ))}
    </div>
  );
}

/**
 * The fight, blown up over the plaza. While the battle runs it shows both cards with their live Power, so
 * battle spells update the numbers. On the 'resolve' event the winner bumps the loser, which shatters;
 * a tie shatters both, and a cancelled battle (Rebuke, Arctic Wind) sends the attacker reeling back.
 */
function BattleStage({ g, fx }: { g: Game; fx: Fx[] }) {
  // Follow the most recent battle only. Its start and resolve events share a battle id, so the stage keeps the
  // same React key from start to finish (re-mounting would replay the shatter).
  const battles = fx.filter((f): f is Extract<Fx, { kind: 'battle' }> => f.kind === 'battle');
  const bid = battles.length ? battles[battles.length - 1].bid : undefined;
  const start = battles.find((f) => f.bid === bid && f.stage === 'start');
  const resolve = battles.find((f) => f.bid === bid && f.stage === 'resolve');
  const live = g.s.battle;
  let att: BattleSide | undefined, def: BattleSide | undefined, outcome: BattleOutcome | undefined;
  if (resolve) { att = resolve.att; def = resolve.def; outcome = resolve.outcome; }
  else if (live && start) { att = g.battleSide(live.attacker, start.att); def = g.battleSide(live.defender, start.def); }
  if (!att || !def || bid === undefined) return null;

  const sides = [{ s: att, role: 'attacker' as const }, { s: def, role: 'defender' as const }].sort((a, b) => a.s.owner - b.s.owner);
  const winner = outcome === 'att' ? att : outcome === 'def' ? def : undefined;
  const anim = (role: 'attacker' | 'defender') => {
    if (!outcome) return '';
    if (outcome === 'ended') return role === 'attacker' ? 'retreat' : '';
    if (outcome === 'both') return 'shatter';
    return (outcome === 'att') === (role === 'attacker') ? 'bump' : 'shatter';
  };
  const caption = !outcome ? 'Battle!' : outcome === 'ended' ? 'The battle is called off'
    : outcome === 'both' ? 'Both fall!' : `${g.def(winner!.cardId).name} wins!`;

  return (
    <div className={`battle-stage ${outcome ? 'resolved' : ''}`} key={bid}>
      <div className="bs-caption">{caption}</div>
      <div className="bs-row">
        {sides.map(({ s, role }, k) => {
          const card = g.def(s.cardId);
          const a = anim(role);
          const printed = card.power ?? 0;
          const dir = k === 0 ? 1 : -1;
          return (
            <div key={role} className={`bs-side ${a} ${s.owner === 0 ? 'me' : 'them'}`} style={{ '--dir': dir } as React.CSSProperties}>
              <div className="bs-role">{role === 'attacker' ? '⚔ Attacker' : '🛡 Defender'}</div>
              <div className="bs-card">
                {a === 'shatter'
                  ? SHARDS.map((sh, i) => (
                    <div key={i} className="bs-shard" style={{ backgroundImage: `url(${card.img})`, clipPath: `polygon(${sh.poly})`, '--tx': `${sh.tx - dir * 70}px`, '--ty': `${sh.ty}px`, '--rot': `${sh.rot}deg` } as React.CSSProperties} />
                  ))
                  : <CardImg card={card} />}
                {fx.filter((f): f is Extract<Fx, { kind: 'cast' }> => f.kind === 'cast' && f.targets.includes(s.uid))
                  .map((c) => <SpellFx key={c.id} id={c.cardId} p={c.p} />)}
                <Pops fx={fx} uid={s.uid} />
              </div>
              <div className={`bs-power ${a === 'shatter' ? 'lost' : ''} ${s.power > printed ? 'up' : s.power < printed ? 'down' : ''}`}>
                {s.power !== printed && <span className="bs-base">{printed} →</span>}
                <b>{s.power}</b>
              </div>
            </div>
          );
        }).flatMap((el, k) => (k === 0 ? [el, <div key="vs" className="bs-vs">VS</div>] : [el]))}
      </div>
    </div>
  );
}

function UnitTile({ g, u }: { g: Game; u: Unit }) {
  const hidden = u.faceDown && u.owner !== 0;
  const d = g.topDef(u);
  const p = g.power(u);
  const base = d.power ?? 0;
  return (
    <div className={`unit owner-${u.owner} ${u.faceDown ? 'facedown' : ''}`} data-card={hidden ? undefined : d.id}>
      <div className="unit-art">
        {!hidden && <img className="unit-illus" src={`art/${d.id}.png`} alt="" draggable={false} onError={(e) => { e.currentTarget.src = d.img; e.currentTarget.className = 'unit-card'; }} />}
        {/* Stealth: a swirl of shadow over the husk; its owner still sees the art faintly through it. */}
        {u.faceDown && <div className={`unit-shadow ${hidden ? 'full' : ''}`} style={{ backgroundImage: `url(${import.meta.env.BASE_URL}fx/StealthShadow.png)` }} aria-hidden />}
      </div>
      <div className="unit-name">{hidden ? 'Face-down' : d.name}</div>
      <div className={`unit-power ${!hidden && p > base ? 'up' : !hidden && p < base ? 'down' : ''}`} title="Power">{hidden ? '?' : p}</div>
      {!hidden && <div className="unit-soul" title="Soul value">{d.souls}</div>}
      {u.stack.length > 1 && <div className="unit-stack" title="Horde size">×{u.stack.length}</div>}
      {u.damage > 0 && <div className="unit-dmg" title={`${u.damage} damage this turn — dies at ${p}; heals at end of turn`}>✸{u.damage}</div>}
      {u.faceDown && !hidden && <div className="unit-flag">Stealthed</div>}
      {u.attachments.length > 0 && <div className="unit-attach">{u.attachments.map((a) => <span key={a.iid} title={g.def(a.cardId).name}>{a.kind === 'freeze' ? '❄' : '🌿'}</span>)}</div>}
    </div>
  );
}

function PromptBox({ g, c, picked, setPicked }: { g: Game; c: Choice; picked: number[]; setPicked: (p: number[]) => void }) {
  return (
    <div className="prompt">
      <p className="prompt-text">{c.text}</p>
      {c.kind === 'yesno' && (
        <div className="prompt-btns"><button className="btn primary" onClick={() => g.answer(true)}>Yes</button><button className="btn ghost" onClick={() => g.answer(false)}>No</button></div>
      )}
      {c.kind === 'option' && (
        <div className="prompt-btns col">
          {c.options.map((o, k) => <button key={o} className="btn" onClick={() => g.answer(k)}>{o}</button>)}
          {c.optional && <button className="btn ghost" onClick={() => g.answer(null)}>Cancel</button>}
        </div>
      )}
      {c.kind === 'unit' && (
        <>
          <p className="muted small">Click a highlighted husk on the board.</p>
          {c.optional && <div className="prompt-btns"><button className="btn ghost" onClick={() => g.answer(null)}>{c.text.includes('finish') ? 'Finish' : 'Cancel'}</button></div>}
        </>
      )}
      {c.kind === 'space' && (
        <>
          <p className="muted small">Click a highlighted space.</p>
          {c.optional && <div className="prompt-btns"><button className="btn ghost" onClick={() => g.answer(null)}>Skip</button></div>}
        </>
      )}
      {c.kind === 'units' && (
        <>
          <p className="muted small">Click husks to select them ({picked.length} chosen{c.max < c.options.length ? `, max ${c.max}` : ''}).</p>
          <div className="prompt-btns">
            <button className="btn primary" disabled={picked.length < c.min} onClick={() => g.answer(picked)}>Done</button>
            {picked.length > 0 && <button className="btn ghost" onClick={() => setPicked([])}>Clear</button>}
          </div>
        </>
      )}
      {c.kind === 'battleSpell' && (
        <>
          <p className="muted small">Click a glowing battle spell in your hand, or pass.</p>
          <div className="prompt-btns"><button className="btn primary" onClick={() => g.answer(null)}>Pass</button></div>
        </>
      )}
      {c.kind === 'cards' && <p className="muted small">Choose in the window.</p>}
    </div>
  );
}

function CardsPrompt({ g, c }: { g: Game; c: Extract<Choice, { kind: 'cards' }> }) {
  const [sel, setSel] = useState<number[]>([]);
  const toggle = (iid: number) => setSel((s) => (s.includes(iid) ? s.filter((x) => x !== iid) : s.length < c.max ? [...s, iid] : c.max === 1 ? [iid] : s));
  const ok = sel.length >= c.min && sel.length <= c.max;
  return (
    <div className="modal-backdrop">
      <div className="modal cards-modal">
        <h2>{c.text}</h2>
        <p className="muted small">{c.min === c.max ? `Choose ${c.min}.` : `Choose ${c.min}–${c.max}.`}</p>
        <div className="pick-grid">
          {c.options.map((i) => (
            <div key={i.iid} className={`pick ${sel.includes(i.iid) ? 'on' : ''}`} onClick={() => toggle(i.iid)}><CardImg card={g.def(i)} /></div>
          ))}
        </div>
        <div className="prompt-btns">
          <button className="btn primary" disabled={!ok} onClick={() => g.answer(sel)}>Confirm</button>
          {c.min === 0 && <button className="btn ghost" onClick={() => g.answer([])}>None</button>}
        </div>
      </div>
    </div>
  );
}

type PileRef = { p: PlayerId; zone: 'purgatory' | 'souls' };

function PileModal({ g, title, cards, souls, onClose }: { g: Game; title: string; cards: Inst[]; souls: boolean; onClose: () => void }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal cards-modal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        <div className="pick-grid">
          {cards.map((i) => (
            <div key={i.iid} className="pick static">
              {i.faceDown ? <><img className="card-img" src="cards/CardBack.png?v=2" alt="Drowned card" /><span className="pile-tag">Drowned</span></> : <CardImg card={g.def(i)} />}
              {souls && <span className="pile-tag soul">◆ {g.soulValue(i)}</span>}
            </div>
          ))}
          {!cards.length && <p className="muted">Empty.</p>}
        </div>
        <div className="prompt-btns"><button className="btn ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
