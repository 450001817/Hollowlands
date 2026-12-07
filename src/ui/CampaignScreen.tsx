import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CHAMPION_POINTS, CHALLENGE_RATE, challengeGain, Campaign, isRareCard, type CPlayer, DECK_SIZE, DRAFT_TOTAL, type OpenedPack, PACK_SETS, PACK_SET_NAMES, type PackSet, autoBuild, type Duel, type Encounter, type EngageOpts, PACK_SIZE, START_SOUL,
  type ScenarioResult, loadCampaign, regionName, saveCampaign,
} from '../campaign/campaign';
import { BODY_HEIGHT, REGION_INFO, WAGER_DISCOUNT, bodySize } from '../campaign/regions';
import { type Look, loadProfile, lookFor, playerLook } from '../campaign/profile';
import { characterUrl, useCharacter } from './character';
import { PackOpening } from './PackOpening';
import { sfx } from './sound';
import { connection, useOnline } from '../net/client';
import { useAccount } from '../net/account';
import { signedIn } from '../storage';
import type { OnlineCampaign } from '../net/online-campaign';
import { OnlineGameMenu, OnlineGameScreen } from './OnlineGame';
/** Is this an online game (run by the server)? */
const isOnline = (c: Campaign): c is OnlineCampaign => (c as unknown as { online?: boolean }).online === true;
import { useMusic } from './music';
import { DEBUFFS, SCHOOLS, describeReward, getScenario, schoolSpells } from '../campaign/scenarios';
import { BRANCHES, SKILLS, type SkillId, cannotLearn, conjureCost } from '../campaign/skills';
import { ENTRY_SCENE, type Exit, WORLD, WORLD_REGIONS, type WorldRegion, sceneId } from '../campaign/world';
import { BotAgent } from '../game/bot';
import { getCard } from '../game/cards';
import { Game } from '../game/engine';
import type { PlayerId } from '../game/types';
import SCENE_LAYOUT from '../campaign/scene-layout.json';
import SPRITES from '../campaign/sprites.json';
import './campaign.css';
import { DeckRegions, CardDetails, CardImg, CardStepper } from './cardui';
import { HumanAgent, Match } from './Match';

function useCampaign(c: Campaign | null) {
  const [, set] = useState(0);
  useEffect(() => (c ? c.subscribe(() => { set((v) => v + 1); saveCampaign(c); }) : undefined), [c]);
}

/** `theme`: the region whose look the battle board takes (creature battles); none = the Acropolis. */
type Duelists = { left?: string; right?: string };
/** No one reshuffles Purgatory in a campaign match: when a deck runs out, that side simply stops drawing. */
type Fight = (deck: string[], name: string, title: string, onDone: (w: PlayerId | 'draw') => void, theme?: WorldRegion, duelists?: Duelists) => void;
type Battle = { game: Game; title: string; onDone: (winner: PlayerId | 'draw') => void; theme?: WorldRegion; duelists?: Duelists };

/** Puts a region's look (themes.css) on the whole page while it's set. */
export function useRegionTheme(region: WorldRegion | undefined) {
  useEffect(() => {
    if (region) document.body.dataset.theme = region; else delete document.body.dataset.theme;
    return () => { delete document.body.dataset.theme; };
  }, [region]);
}

/** A game: online (run by the server) when one is under way or gathering, otherwise a solo game in this browser. */
export function CampaignScreen({ onMatchChange }: { onMatchChange: (b: boolean) => void }) {
  const on = useOnline();
  const me = useAccount();
  if (on.campaign || on.lobby || connection.hasGame()) return <OnlineGameScreen onMatchChange={onMatchChange} />;
  // Signed in, a solo game runs on the server too, so its prize cards are real: pick up the saved one, or start one.
  if (me?.hasSolo) return <OnlineGameScreen onMatchChange={onMatchChange} resume />;
  if (me) return <NewGame onStart={(n) => connection.soloGame(n)} />;
  return <LocalCampaignScreen onMatchChange={onMatchChange} />;
}

function LocalCampaignScreen({ onMatchChange }: { onMatchChange: (b: boolean) => void }) {
  const [c, setC] = useState<Campaign | null>(() => loadCampaign());
  const [battle, setBattle] = useState<Battle | null>(null);
  useCampaign(c);
  // A creature battle takes its region's look; so does exploring. Duels in the Acropolis keep the marble.
  useRegionTheme(battle ? battle.theme : c?.s.phase === 'explore' && c.human.run && !c.human.recalled ? WORLD[c.human.run.scene].region : undefined);
  // Exploring plays the region's theme; the rest of a game (draft, map, duels lobby, prizes) the Acropolis's.
  const exploring = c?.s.phase === 'explore' && c.human.run && !c.human.recalled ? WORLD[c.human.run.scene].region : undefined;
  useMusic(exploring ? 'explore' : 'acropolis', exploring ?? 'Acropolis');

  const fight: Fight = (deck, name, title, onDone, theme, duelists) => {
    const seed = Math.floor(Math.random() * 2 ** 31);
    const first: PlayerId = Math.random() < 0.5 ? 0 : 1;
    const g = Game.create({ decks: [c!.human.build, deck], names: ['You', name], seed, first, arena: theme }, [new HumanAgent(), new BotAgent()], 280);
    g.paceFor = [1, 1.8];
    if (import.meta.env.DEV) (window as unknown as { __hollow: Game }).__hollow = g;
    setBattle({ game: g, title, onDone, theme, duelists });
    onMatchChange(true);
    void g.startAction();
  };
  const endFight = () => {
    const b = battle!;
    setBattle(null);
    onMatchChange(false);
    b.onDone(b.game.s.winner ?? 1);
  };

  if (battle) return <Match key={battle.title + battle.game.s.rng} game={battle.game} title={battle.title} onExit={endFight} duelists={battle.duelists} musicPlace={battle.theme ?? 'Acropolis'} />;
  if (!c) return <NewGame onStart={(n) => { const g = Campaign.create({ players: n, look: playerLook() }); saveCampaign(g); setC(g); }} />;
  if (import.meta.env.DEV) (window as unknown as { __campaign: Campaign }).__campaign = c;

  return <CampaignBody c={c} fight={fight} quit={() => { saveCampaign(null); setC(null); }} onNew={() => { saveCampaign(null); setC(null); }} />;
}

/**
 * The game itself (draft, deck building, runs, duels, prizes), for a local game or an online one. `quit` leaves it;
 * `onNew` starts another once it's over.
 */
export function CampaignBody({ c, fight, quit, onNew }: { c: Campaign; fight: Fight; quit: () => void; onNew: () => void }) {
  const [editing, setEditing] = useState<false | Tab>(false);
  const s = c.s;
  return (
    <div className="page campaign">
      <div className="campaign-head">
        <h1>{s.phase === 'draft' ? 'The Draft' : s.phase === 'build' ? 'Build your deck' : s.phase === 'reward' ? 'Prizes' : s.phase === 'over' ? 'The Champion' : `Round ${s.round}`}</h1>
        <span className="muted">{phaseHint(c)}</span>
        {c.timer && s.phase !== 'prep' && !c.human.recalled && <Countdown until={c.timer.until} label={c.timer.label} />}
        {s.phase !== 'draft' && s.phase !== 'build' && s.phase !== 'prep' && !c.human.recalled && s.phase !== 'reward' && s.phase !== 'over' && (
          <button className={`btn small ${c.deckReady(c.me) ? '' : 'danger'}`} onClick={() => setEditing('deck')}>Deck {c.human.build.length}/{DECK_SIZE}</button>
        )}
        {/* Empowerment can be spent any time after the draft, deck building included (conjured cards join the deck editor at once). */}
        {s.phase !== 'draft' && s.phase !== 'reward' && s.phase !== 'over' && (
          <button className={`btn small${c.human.skill ? ' glow' : ''}`} onClick={() => setEditing('skills')}>Character{c.human.skill ? ` · ${c.human.skill} empowerment${c.human.skill > 1 ? "s" : ""}` : ''}</button>
        )}
        {s.phase === 'over' ? <button className="btn small ghost" onClick={quit}>Close</button> : <AbandonButton onConfirm={quit} />}
      </div>
      <div className="campaign-body">
        <div className="campaign-main">
          {s.phase === 'draft' && <DraftView c={c} />}
          {s.phase === 'build' && (c.human.ready
            ? <div className="panel others"><h2>Ready</h2><p className="muted">Waiting for {c.humans.filter((p) => !p.ready).map((p) => p.name).join(', ')} to finish their decks…</p></div>
            : <DeckEditor c={c} onDone={() => c.finishBuild()} doneLabel={c.humans.length > 1 ? 'Ready' : 'Start the first run'} />)}
          {(s.phase === 'region' || s.phase === 'explore') && !c.human.run && <RegionSelect c={c} />}
          {(s.phase === 'region' || s.phase === 'explore') && c.human.run && !c.human.recalled && <Explore c={c} fight={fight} />}
          {s.phase === 'others' && <Others c={c} />}
          {(s.phase === 'prep' || ((s.phase === 'region' || s.phase === 'explore') && c.human.recalled)) && <PrepView c={c} />}
          {(s.phase === 'duels' || s.phase === 'finals') && <Duels c={c} fight={fight} />}
          {s.phase === 'reward' && <Reward c={c} />}
          {s.phase === 'over' && <Over c={c} onNew={onNew} />}
        </div>
        {s.phase !== 'draft' && s.phase !== 'build' && s.phase !== 'explore' && s.phase !== 'duels' && s.phase !== 'finals' && <Standings c={c} />}
      </div>
      {editing && <CharacterScreen c={c} tab={editing} onTab={setEditing} onClose={() => setEditing(false)} />}
    </div>
  );
}

/** Two-step button (no browser confirm(), which some embedded browsers block). */
function AbandonButton({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t); }, [armed]);
  return <button className={`btn small ${armed ? 'danger' : 'ghost'}`} onClick={() => (armed ? onConfirm() : setArmed(true))}>{armed ? 'Click again to abandon' : 'Abandon game'}</button>;
}

function phaseHint(c: Campaign) {
  switch (c.s.phase) {
    case 'draft': { const d = c.s.draft!; return `Pack ${d.round + 1} of 3 · pick ${PACK_SIZE - d.packs[0].length + 1} of ${PACK_SIZE}`; }
    case 'build': return `Build a ${DECK_SIZE}-card deck from the cards you drafted.`;
    case 'region': return 'Choose where to send your soul.';
    case 'explore': { if (!c.human.run || c.human.recalled) return c.human.recalled ? 'Your soul is home. Waiting for the others…' : 'Choose where to send your soul.'; const sc = WORLD[c.human.run.scene]; return `${regionName(sc.region)} · ${TIER_NAMES[sc.tier]} · ${sc.subject}`; }
    case 'others': return 'The other souls are still out in the wilds…';
    case 'prep': return c.s.prepFor === 'finals' ? 'Build your deck for the standoff.' : 'Build your deck for the champion duel.';
    case 'duels': return 'The souls return. Duel in the Acropolis.';
    case 'finals': return 'A standoff for the crown.';
    case 'reward': return 'Open your prize packs.';
    case 'over': return '';
  }
}

function NewGame({ onStart }: { onStart: (players: number) => void }) {
  const [n, setN] = useState(6);
  return (
    <div className="page setup new-game">
      <div className="setup-card panel">
        <h1>A New Game</h1>
        <p>Draft a deck from the Acropolis, then send your soul into the wilds each round to bind husks and unearth spells while your body duels in the Acropolis.
          The first to {CHAMPION_POINTS} champion points becomes Champion, and everyone opens prize packs for their permanent collection.</p>
        <label className="field">Players
          <div className="seg">{[4, 5, 6, 7, 8].map((k) => <button key={k} className={k === n ? 'on' : ''} onClick={() => setN(k)}>{k}</button>)}</div>
        </label>
        <p className="muted small">You and {n - 1} bots{signedIn() ? ', saved to your account' : ', in this browser'}.</p>
        <div className="setup-actions"><button className="btn primary" onClick={() => onStart(n)}>Begin the draft</button></div>
      </div>
      <OnlineGameMenu />
    </div>
  );
}

// ───────────── Draft ─────────────
function DraftView({ c }: { c: Campaign }) {
  const d = c.s.draft!;
  const pack = d.packs[c.me];
  const picks = d.picks[c.me];
  const picked = d.chosen?.[c.me] ?? null;
  const waitingOn = c.humans.filter((p) => d.chosen && d.chosen[p.seat] === null && p.seat !== c.me).map((p) => p.name);
  return (
    <div className="draft">
      {/* The ritual dais in the depths of the Acropolis: the pack is laid out on it. */}
      <img className="draft-scene" src="draft/dais.png" alt="" />
      <div className="draft-pack">
        <div className="panel-head"><h2>{picked === null ? 'Choose a card' : `Waiting for ${waitingOn.join(', ') || 'the others'} to pick…`}</h2><span className="muted small">The rest of the pack passes {d.round % 2 ? 'right' : 'left'}.</span></div>
        <div className="draft-grid">
          {pack.map((id, i) => (
            <button key={i} className={`draft-card${picked === i ? ' picked' : ''}`} disabled={picked !== null} onClick={() => c.draftPick(i)}>
              <CardImg card={getCard(id)} />
            </button>
          ))}
        </div>
      </div>
      <div className="panel draft-picks">
        <div className="panel-head"><h2>Your picks</h2><span className="muted small">{picks.length} / {DRAFT_TOTAL}</span></div>
        <DeckList cards={picks} />
      </div>
    </div>
  );
}

function DeckList({ cards, onPick, filter }: { cards: string[]; onPick?: (id: string) => void; filter?: (id: string) => boolean }) {
  const counts = new Map<string, number>();
  for (const id of cards) if (!filter || filter(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const rows = [...counts].map(([id, n]) => ({ c: getCard(id), n }))
    .sort((a, b) => (a.c.type === b.c.type ? (a.c.power ?? a.c.cost ?? 0) - (b.c.power ?? b.c.cost ?? 0) : a.c.type === 'creature' ? -1 : 1));
  return (
    <ul className="deck-rows">
      {rows.map(({ c, n }) => (
        <li key={c.id} className={onPick ? 'pickable' : ''} onClick={onPick ? () => onPick(c.id) : undefined} title={c.text}>
          <span className="n">{n}×</span> {c.name}
          <span className="muted small">{c.type === 'spell' ? `spell ${c.cost}` : `${c.power} power`}</span>
        </li>
      ))}
      {!rows.length && <li className="muted small">None.</li>}
    </ul>
  );
}

// ───────────── Character ─────────────
type Tab = 'deck' | 'skills' | 'conjure';
/** Your Soul Mage on the left; the deck and skill tree on the right. */
function CharacterScreen({ c, tab, onTab, onClose }: { c: Campaign; tab: Tab; onTab: (t: Tab) => void; onClose: () => void }) {
  const p = c.human;
  const look = playerLook();
  const body = useCharacter(look), soul = useCharacter(look, true);
  const name = loadProfile()?.name ?? 'Your Soul Mage';
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal character-screen" onClick={(e) => e.stopPropagation()}>
        <div className="char-left">
          <div className="char-stage">
            {soul && <img className="char-soul" src={soul} alt="" />}
            {body && <img className="char-portrait" src={body} alt={name} />}
          </div>
          <h2>{name}</h2>
          <p className="muted small">Change your look from the main menu.</p>
          <ul className="char-stats">
            <li><span>Champion points</span><b className="gold">{p.champ}/{CHAMPION_POINTS}</b></li>
            <li><span>Empowerments</span><b className="gold">{p.skill}</b></li>
            <li><span>Deck</span><b>{p.build.length}/{DECK_SIZE}</b></li>
            <li><span>Cards owned</span><b>{p.deck.length}</b></li>
          </ul>
        </div>
        <div className="char-right">
          <div className="char-tabs">
            {([['deck', 'Deck'], ['skills', 'Skills'], ['conjure', 'Conjure']] as [Tab, string][]).map(([id, label]) => (
              <button key={id} className={`btn small ${tab === id ? 'primary' : 'ghost'}`} onClick={() => onTab(id)}>{label}</button>
            ))}
            <button className="btn small ghost close" onClick={onClose}>Close</button>
          </div>
          {tab === 'deck' && (c.canBuild()
            ? <DeckEditor c={c} onDone={onClose} doneLabel="Done" />
            : <div className="deck-readonly"><p className="muted">Decks are built after the draft and before each champion match. Cards you bind or find now join your collection, ready for then.</p><DeckList cards={p.build} /></div>)}
          {tab === 'skills' && <SkillTree c={c} />}
          {tab === 'conjure' && <Conjure c={c} />}
        </div>
      </div>
    </div>
  );
}


/** Three branches of three tiers; spend skill points earned in the wilds. */
/** Spend empowerment to conjure another copy of a card you own: it costs one per copy you already have. */
function Conjure({ c }: { c: Campaign }) {
  const p = c.human;
  const owned = new Map<string, number>();
  for (const id of p.deck) owned.set(id, (owned.get(id) ?? 0) + 1);
  const list = [...owned].map(([id, n]) => ({ c: getCard(id), n, rare: isRareCard(id), cost: conjureCost(n, isRareCard(id)) }))
    .sort((a, b) => a.cost - b.cost || a.c.name.localeCompare(b.c.name));
  return (
    <div className="panel conjure">
      <div className="panel-head"><h2>Conjure</h2><span className="gold">{p.skill} empowerment{p.skill === 1 ? '' : 's'}</span></div>
      <p className="muted small">Spend empowerment to conjure another copy of a card you own. It costs one empowerment for each copy you already have (the second copy costs 1, the third 2), or three for a rare (3, then 6).</p>
      <div className="conjure-grid">
        {list.map(({ c: card, n, rare, cost }) => (
          <button key={card.id} className="conjure-card" disabled={p.skill < cost} onClick={() => c.conjure(c.me, card.id)} title={p.skill < cost ? `Needs ${cost} empowerment` : `Conjure another ${card.name}`}>
            <CardImg card={card} />
            <span className="conjure-info"><span>Own {n}{rare && <em className="conjure-rare"> · Rare</em>}</span><b className={p.skill >= cost ? 'gold' : 'bad'}>Cost {cost}</b></span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SkillTree({ c }: { c: Campaign }) {
  const p = c.human;
  const known = p.skills ?? [];
  return (
    <div className="panel skill-tree">
      <div className="panel-head"><h2>Skill tree</h2><span className="gold">{p.skill} empowerment{p.skill === 1 ? '' : 's'}</span></div>
      <div className="skill-branches">
        {BRANCHES.map((b) => (
          <div key={b.id} className="skill-branch">
            <h3>{b.id}</h3>
            <p className="muted small">{b.text}</p>
            {SKILLS.filter((k) => k.branch === b.id).map((k) => {
              const why = cannotLearn(k.id as SkillId, known, p.skill);
              const learned = known.includes(k.id);
              return (
                <button key={k.id} className={`skill-node${learned ? ' learned' : why ? ' locked' : ' ready'}`} disabled={!!why} onClick={() => c.learn(c.me, k.id)} title={why ?? 'Learn it'}>
                  <span className="skill-icon">{k.icon}</span>
                  <span className="skill-body"><b>{k.name}</b><span className="small">{k.text}</span></span>
                  <span className="skill-cost">{learned ? '✓' : k.cost}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ───────────── Deck building ─────────────
/** Build exactly DECK_SIZE cards from everything you own. Click a card to add it; click it in the list to take it out. */
function DeckEditor({ c, onDone, doneLabel }: { c: Campaign; onDone: () => void; doneLabel: string }) {
  const p = c.human;
  const owned = new Map<string, number>();
  for (const id of p.deck) owned.set(id, (owned.get(id) ?? 0) + 1);
  const inDeck = (id: string) => p.build.filter((x) => x === id).length;
  const ids = [...owned.keys()].sort((a, b) => {
    const A = getCard(a), B = getCard(b);
    if (A.type !== B.type) return A.type === 'creature' ? -1 : 1;
    return (A.power ?? A.cost ?? 0) - (B.power ?? B.cost ?? 0) || A.name.localeCompare(B.name);
  });
  const add = (id: string) => { if (p.build.length < DECK_SIZE && inDeck(id) < owned.get(id)!) c.setBuild(c.me, [...p.build, id]); };
  const remove = (id: string) => { const k = p.build.lastIndexOf(id); if (k >= 0) c.setBuild(c.me, p.build.filter((_, i) => i !== k)); };
  const ready = c.deckReady(c.me);
  return (
    <div className="deck-editor">
      <div className="panel deck-owned">
        <div className="panel-head"><h2>Your cards</h2><span className="muted small">{p.deck.length} owned · click a card or use + and −</span></div>
        <div className="owned-grid">
          {ids.map((id) => {
            const n = owned.get(id)!, used = inDeck(id);
            return (
              <div key={id} className={`owned-card${used >= n ? ' full' : ''}`}>
                <button className="owned-art" onClick={() => add(id)} title={getCard(id).text}><CardImg card={getCard(id)} /></button>
                <CardStepper name={getCard(id).name} inDeck={used} owned={n} canAdd={used < n && p.build.length < DECK_SIZE} onAdd={() => add(id)} onRemove={() => remove(id)} />
              </div>
            );
          })}
        </div>
      </div>
      <div className="panel deck-list">
        <div className="panel-head"><h2>Deck</h2><span className={ready ? 'gold' : 'bad'}>{p.build.length}/{DECK_SIZE}</span></div>
        <DeckRegions cards={p.build} />
        <p className="muted small">Click a card to take it out.</p>
        <DeckList cards={p.build} onPick={remove} />
        <div className="setup-actions">
          <button className="btn small ghost" onClick={() => c.setBuild(c.me, autoBuild(p.deck))}>Suggest</button>
          <button className="btn small ghost" onClick={() => c.setBuild(c.me, [])}>Clear</button>
        </div>
        <button className="btn primary" disabled={!ready} onClick={onDone}>{ready ? doneLabel : `Choose ${Math.max(0, Math.min(DECK_SIZE, p.deck.length) - p.build.length)} more`}</button>
      </div>
    </div>
  );
}

// ───────────── Region choice ─────────────
/** Where each region lies on the island map (public/map/island.png): a quarter of the island around the Acropolis. */
const ISLAND: Record<WorldRegion, { from: number; to: number; label: [number, number] }> = {
  Bloodflats: { from: 180, to: 270, label: [27, 30] },
  DarkForest: { from: 270, to: 360, label: [73, 30] },
  Peaks: { from: 0, to: 90, label: [73, 72] },
  Vast: { from: 90, to: 180, label: [27, 72] },
};
const ISLAND_CENTER = { x: 50, y: 50, inner: 13, outer: 47 };
/** An annular wedge (percent coordinates, angles clockwise from east) for a region's clickable area. */
function wedge(from: number, to: number) {
  const { x, y, inner, outer } = ISLAND_CENTER;
  const pt = (r: number, deg: number) => `${(x + r * Math.cos((deg * Math.PI) / 180)).toFixed(2)} ${(y + r * Math.sin((deg * Math.PI) / 180)).toFixed(2)}`;
  return `M ${pt(inner, from)} L ${pt(outer, from)} A ${outer} ${outer} 0 0 1 ${pt(outer, to)} L ${pt(inner, to)} A ${inner} ${inner} 0 0 0 ${pt(inner, from)} Z`;
}

/** Choose where to send your soul: the island of the Acropolis, with the four regions around it. */
function RegionSelect({ c }: { c: Campaign }) {
  const [hover, setHover] = useState<WorldRegion | null>(null);
  const [mapOk, setMapOk] = useState(true);
  if (!mapOk) return <RegionTiles c={c} />;
  const info = hover ? REGION_INFO[hover] : null;
  return (
    <div className="island-select">
      <div className="island">
        <img className="island-map" src="map/island.png" alt="The island of the Acropolis" onError={() => setMapOk(false)} />
        <svg className="island-zones" viewBox="0 0 100 100" preserveAspectRatio="none">
          {WORLD_REGIONS.map((r) => (
            <path key={r} d={wedge(ISLAND[r].from, ISLAND[r].to)} className={`zone${hover === r ? ' hover' : ''}`}
              onMouseEnter={() => setHover(r)} onMouseLeave={() => setHover(null)} onClick={() => c.chooseRegion(c.me, r)}>
              <title>{REGION_INFO[r].name}</title>
            </path>
          ))}
        </svg>
        {WORLD_REGIONS.map((r) => (
          <span key={r} className={`island-label${hover === r ? ' hover' : ''}`} style={{ left: `${ISLAND[r].label[0]}%`, top: `${ISLAND[r].label[1]}%` }}>{REGION_INFO[r].name.replace('The ', '')}</span>
        ))}
        <span className="island-label center" style={{ left: '50%', top: '61%' }}>Acropolis</span>
      </div>
      <div className="panel island-info">
        {info ? (<>
          <h2>{info.name}</h2>
          <p>{info.blurb}</p>
          <SceneImg src={WORLD[sceneId(hover!, ENTRY_SCENE)].img} tint={info.tint} />
          {(() => {
            const inDeck = c.human.build.filter((id) => getCard(id).region === hover).length;
            const owned = c.human.deck.filter((id) => getCard(id).region === hover).length;
            return (
              <p className="small muted">
                Your deck: {inDeck} {info.name.replace('The ', '')} card{inDeck === 1 ? '' : 's'} ({owned} owned). Husks from here fight at +1 Power in its battles, yours and the wild ones alike.
              </p>
            );
          })()}
          <p className="muted small">Click to send your soul here.</p>
        </>) : (<>
          <h2>The Island of the Acropolis</h2>
          <p>Your body stays to duel in the Acropolis. Choose where your soul goes this round: point at a land to look closer, then click it.</p>
        </>)}
      </div>
    </div>
  );
}

/** Fallback region choice (no map art): one tile per region. */
/** What each tier of a region is called in the UI. */
const TIER_NAMES: Record<1 | 2 | 3, string> = { 1: 'the outskirts', 2: 'the deep wilds', 3: 'the summit' };

function RegionTiles({ c }: { c: Campaign }) {
  return (
    <div className="region-select">
      {WORLD_REGIONS.map((r) => {
        const info = REGION_INFO[r];
        return (
          <button key={r} className="region-tile" onClick={() => c.chooseRegion(c.me, r)}>
            <SceneImg src={WORLD[sceneId(r, ENTRY_SCENE)].img} tint={info.tint} />
            <div className="region-tile-text"><h2>{info.name}</h2><p>{info.blurb}</p></div>
          </button>
        );
      })}
    </div>
  );
}

/** A scene background; scenes without art yet show a tinted placeholder. */
function SceneImg({ src, tint }: { src: string; tint: string }) {
  const [ok, setOk] = useState(true);
  useEffect(() => setOk(true), [src]);
  return ok
    ? <img className="scene-img" src={src} alt="" onError={() => setOk(false)} />
    : <div className="scene-img scene-fallback" style={{ ['--tint' as string]: tint }} />;
}

/** A sprite with a fallback (card art for creatures, an icon for scenarios). */
function Sprite({ src, fallback }: { src: string; fallback: React.ReactNode }) {
  const [ok, setOk] = useState(true);
  return ok ? <img className="sprite" src={src} alt="" onError={() => setOk(false)} /> : <>{fallback}</>;
}

// ───────────── Exploring the world ─────────────
// Scene art is 458×256; the walkable ground is roughly the bottom third. Sprites are sized by a target height in those
// scene pixels taken from how big the creature really is, so a jackalope stands knee-high to a goblin and a whale dwarfs both.
const SCENE_W = 458, SCENE_H = 256;
/** Width of a sprite as a % of the scene for a target height, capped so wide sprites (whales, wrecks) don't swamp it. */
function spritePct(id: string, targetH: number, maxPct: number, fallback: number): number {
  const s = (SPRITES as Record<string, { w: number; h: number }>)[id];
  if (!s) return fallback;
  return Math.min(maxPct, ((s.w / s.h) * targetH / SCENE_W) * 100);
}
// Each scene has spots picked from its depth map (scripts/build-scene-layers.mjs): where things stand, how big they
// look there (further = smaller), and a foreground layer of whatever in the scene is nearer than that spot.
type Spot = { x: number; y: number; scale: number; depth: number; layer: { src: string; x: number; y: number; w: number; h: number } | null };
const LAYOUT = SCENE_LAYOUT as Record<string, { creatures: Spot[]; scenarios: Spot[] }>;
const FALLBACK: { creatures: Spot[]; scenarios: Spot[] } = {
  creatures: [{ x: 50, y: 90, scale: 1, depth: 150, layer: null }, { x: 31, y: 80, scale: 0.75, depth: 110, layer: null }, { x: 66, y: 72, scale: 0.55, depth: 90, layer: null }],
  scenarios: [{ x: 16, y: 92, scale: 1, depth: 170, layer: null }, { x: 85, y: 92, scale: 1, depth: 170, layer: null }],
};
/** `height`: how tall it stands, in % of the scene (things at clearly different depths don't need to be pushed apart). */
type Item = { key: string; spot: Spot; width: number; height: number };
/**
 * Moves sprites sideways until none overlap (with a small gap), keeping each inside the scene and as close to its spot
 * as possible. A large scene layout can still fit five sprites; if it can't, they shrink until they do.
 */
function spreadOut(items: Item[]): Record<string, Item> {
  const GAP = 1.5, EDGE = 9; // keep clear of the exit arrows at the scene's edges
  let list = items.map((it) => ({ ...it, x: it.spot.x }));
  const room = 100 - 2 * EDGE;
  const need = list.reduce((a, it) => a + it.width, 0) + GAP * Math.max(0, list.length - 1);
  // Only if everything were in one row could they fail to fit: shrink then.
  if (need > room * 1.6) list = list.map((it) => ({ ...it, width: it.width * (room * 1.6) / need }));
  /** Do these two share enough of the scene's height to collide (rather than one standing behind the other)? */
  const sameRow = (a: Item, b: Item) => {
    const top = Math.max(a.spot.y - a.height, b.spot.y - b.height), bottom = Math.min(a.spot.y, b.spot.y);
    return bottom - top > 0.35 * Math.min(a.height, b.height);
  };
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = list[i].x <= list[j].x ? [list[i], list[j]] : [list[j], list[i]];
      if (!sameRow(a, b)) continue;
      const overlap = a.x + a.width / 2 + GAP - (b.x - b.width / 2);
      if (overlap > 0.01) { a.x -= overlap / 2; b.x += overlap / 2; moved = true; }
    }
    for (const it of list) it.x = Math.min(100 - EDGE - it.width / 2, Math.max(EDGE + it.width / 2, it.x));
    if (!moved) break;
  }
  return Object.fromEntries(list.map((it) => [it.key, { key: it.key, width: it.width, height: it.height, spot: { ...it.spot, x: it.x } }]));
}
/** Things nearer the viewer draw over things further away; a spot's foreground layer sits just above whatever stands there. */
const zFor = (s: Spot) => 10 + s.depth * 2;
/** A thing standing on a spot, plus the slice of scenery in front of it. */
function Placed({ spot, width, children, className, onClick, title }: { spot: Spot; width: number; children: React.ReactNode; className: string; onClick: () => void; title: string }) {
  return (
    <>
      <button className={className} style={{ left: `${spot.x}%`, bottom: `${100 - spot.y}%`, width: `${width}%`, zIndex: zFor(spot) }} onClick={onClick} title={title}>
        {children}
      </button>
      {spot.layer && (
        <img className="scene-layer" src={spot.layer.src} alt="" style={{ left: `${spot.layer.x}%`, top: `${spot.layer.y}%`, width: `${spot.layer.w}%`, height: `${spot.layer.h}%`, zIndex: zFor(spot) + 1 }} />
      )}
    </>
  );
}
/** How long the camera takes to pan between scenes (matches .scene-pan in campaign.css). */
const SCENE_PAN_MS = 1000;
/**
 * The camera pans from one scene to the next: both scenes side by side (or stacked, for climbs and descents) on a
 * strip that slides across, pulling back with a slight 3D tilt mid-way, then fades out over the live scene.
 */
function ScenePan({ from, to, dir }: { from: string; to: string; dir: Exit }) {
  // The central paths (climbing deeper, or backtracking) dive into the path instead: zoom toward it, a flash of dark,
  // and the new scene settles in out of the darkness.
  if (dir === 'up' || dir === 'down') {
    return (
      <div className={`scene-pan scene-dive dive-${dir}`} aria-hidden>
        <img className="scene-img dive-from" src={from} alt="" />
        <img className="scene-img dive-to" src={to} alt="" />
        <div className="dive-flash" />
      </div>
    );
  }
  return (
    <div className={`scene-pan pan-${dir}`} aria-hidden>
      <div className="pan-strip">
        <img className="scene-img pan-from" src={from} alt="" />
        <img className="scene-img pan-to" src={to} alt="" />
      </div>
    </div>
  );
}
const KIND_ICON = { shrine: '✦', trial: '⚿', champion: '⚔', search: '?', gamble: '◎' } as const;

function Explore({ c, fight }: { c: Campaign; fight: Fight }) {
  const p = c.human;
  const run = p.run!;
  const scene = WORLD[run.scene];
  const here = run.scenes[run.scene];
  const [sel, setSel] = useState<{ kind: 'creature'; key: number } | { kind: 'scenario'; idx: number } | { kind: 'shade'; seat: number } | null>(null);
  useEffect(() => setSel(null), [run.scene]);
  const firstScene = useRef(true);
  useEffect(() => { if (firstScene.current) { firstScene.current = false; return; } sfx('travel'); }, [run.scene]);
  // Travelling pans the camera across to the next scene in the direction taken, instead of cutting.
  const prevScene = useRef(run.scene);
  const lastExit = useRef<Exit | null>(null);
  const [trans, setTrans] = useState<{ from: string; to: string; dir: Exit; n: number } | null>(null);
  useEffect(() => {
    if (prevScene.current === run.scene) return;
    const from = WORLD[prevScene.current].img;
    prevScene.current = run.scene;
    const dir = lastExit.current ?? 'right'; // read now: the state updater below runs later, after this is cleared
    setTrans((t) => ({ from, to: WORLD[run.scene].img, dir, n: (t?.n ?? 0) + 1 }));
    lastExit.current = null;
    const id = window.setTimeout(() => setTrans(null), SCENE_PAN_MS);
    return () => clearTimeout(id);
  }, [run.scene]);
  const spots = LAYOUT[run.scene] ?? FALLBACK;
  // Other players exploring this scene right now, seen as their souls.
  // Bots explore too; once a bot's run is over, it has gone home.
  const shades = c.s.players.filter((o) => o.seat !== c.me && o.run && !o.recalled && (o.human || !o.run.done) && o.run.scene === run.scene);
  // Every creature (bound ones too, so binding one doesn't shuffle the rest) and interactable gets its spot, then
  // sprites that would overlap are nudged apart along the ground.
  const placed = spreadOut([
    ...here.scenarios.map((slot, i) => {
      const spot = spots.scenarios[i % spots.scenarios.length];
      return { key: `s${i}`, spot, width: spritePct(slot.id, 68 * spot.scale, 15, 10 * spot.scale), height: (68 * spot.scale / SCENE_H) * 100 };
    }),
    ...here.creatures.map((e, i) => {
      const spot = spots.creatures[i % spots.creatures.length];
      return { key: `c${i}`, spot, width: spritePct(e.cardId, BODY_HEIGHT[bodySize(e.cardId)] * spot.scale, 30, 11 * spot.scale), height: (BODY_HEIGHT[bodySize(e.cardId)] * spot.scale / SCENE_H) * 100 };
    }),
    ...shades.map((o) => ({ key: `p${o.seat}`, spot: SHADE_SPOTS[o.seat % SHADE_SPOTS.length], width: SHADE_W, height: SHADE_H })),
  ]);
  // When a player leaves this scene, their shade dissolves into purple mist that drifts off the way they went.
  const [vanishing, setVanishing] = useState<Vanish[]>([]);
  const seenShades = useRef<{ scene: string; at: Map<number, Omit<Vanish, 'id' | 'dir'>> }>({ scene: run.scene, at: new Map() });
  const shadeKey = shades.map((o) => o.seat).join(',');
  useEffect(() => {
    const now = new Map(shades.map((o) => [o.seat, { name: o.name, look: o.look ?? lookFor(o.seat), spot: placed[`p${o.seat}`].spot, x: placed[`p${o.seat}`].spot.x, width: placed[`p${o.seat}`].width }]));
    const before = seenShades.current;
    if (before.scene === run.scene) {
      for (const [seat, v] of before.at) {
        if (now.has(seat)) continue;
        const o = c.player(seat);
        const dest = o?.run && !o.recalled ? o.run.scene : null;
        const exit = dest ? (Object.keys(scene.exits) as Exit[]).find((x) => scene.exits[x] === dest) : undefined;
        const id = Math.random();
        setVanishing((list) => [...list, { ...v, id, dir: exit ?? 'home' }]);
        window.setTimeout(() => setVanishing((list) => list.filter((x) => x.id !== id)), VANISH_MS);
      }
    } else setVanishing([]);
    seenShades.current = { scene: run.scene, at: now };
  }, [shadeKey, run.scene]); // eslint-disable-line react-hooks/exhaustive-deps
  const shadeSel = sel?.kind === 'shade' ? c.player(sel.seat) : undefined;
  const enc = sel?.kind === 'creature' ? here.creatures.find((e) => e.key === sel.key) : undefined;
  const pending = run.pending[0];

  const battleCreature = (e: Encounter, wager: number) => {
    // Online, the server runs the battle and sends it here.
    if (isOnline(c)) { c.requestBattle(e.key, wager); setSel(null); return; }
    const b = c.startBattle(c.me, e.key, wager);
    if (!b) return;
    setSel(null);
    fight(b.deck, b.name, `Battle in ${regionName(scene.region)}: ${getCard(e.cardId).name} · ${wager} soul wagered`,
      (w) => c.endBattle(c.me, e.key, wager, w === 'draw' ? 'draw' : w === 0), scene.region, { left: characterUrl(playerLook(), true), right: `sprites/${e.cardId}.png` });
  };
  const challenge = (seat: number, wager: number) => {
    // Challenges are between players, so they only happen in online games (the server runs the battle).
    if (isOnline(c)) c.requestChallenge(seat, wager);
    setSel(null);
  };
  const exitLabel = (exit: Exit) => {
    const to = WORLD[scene.exits[exit]!];
    const seen = !!run.scenes[to.id];
    const where = to.region !== scene.region ? `into ${regionName(to.region)}` : seen ? to.subject : 'unexplored';
    const climb = exit === 'up' ? `Climb to ${TIER_NAMES[to.tier]}: ` : exit === 'down' ? `Down to ${TIER_NAMES[to.tier]}: ` : '';
    return `${climb}${where} · ${c.travelCost(p, exit)} soul`;
  };

  return (
    <div className="explore">
      <div className="scene-wrap">
        <div className="scene">
          <SceneImg src={scene.img} tint={REGION_INFO[scene.region].tint} />
          {(Object.keys(scene.exits) as Exit[]).map((exit) => (
            <button key={exit} className={`pathway path-${exit}`} disabled={p.soul < c.travelCost(p, exit) || !!pending} onClick={() => { lastExit.current = exit; c.travel(c.me, exit); }}>
              <span className="path-arrow">{exit === 'left' ? '◀' : exit === 'right' ? '▶' : exit === 'up' ? '▲' : '▼'}</span>
              <span className="path-label">{exitLabel(exit)}</span>
            </button>
          ))}
          {here.scenarios.map((slot, i) => {
            const def = getScenario(slot.id);
            const { spot, width } = placed[`s${i}`];
            return (
              <Placed key={slot.id} spot={spot} width={width} className={`scenario${slot.done ? ' done' : ''}`}
                onClick={() => setSel({ kind: 'scenario', idx: i })} title={def.name}>
                <Sprite src={`sprites/${def.id}.png`} fallback={<span className="scenario-icon">{KIND_ICON[def.kind.t]}</span>} />
                <span className="sprite-name">{def.name}</span>
              </Placed>
            );
          })}
          {here.creatures.map((e, i) => {
            if (e.bound) return null;
            const card = getCard(e.cardId);
            const { spot, width } = placed[`c${i}`];
            return (
              <Placed key={e.key} spot={spot} width={width}
                className={`wild-creature${e.beaten ? ' beaten' : ''}`} onClick={() => setSel({ kind: 'creature', key: e.key })} title={card.name}>
                <Sprite src={`sprites/${card.id}.png`} fallback={<CardImg card={card} className="wild-card" />} />
                <span className="sprite-name">{card.name} · Power {card.power}</span>
                {/* Always visible: what it costs to bind, and whether you've beaten it. */}
                <span className={`sprite-chip${e.beaten ? ' beaten' : ''}${c.costNow(c.me, e) > p.soul ? ' dear' : ''}${e.cardId === run.bounty && !run.bountyClaimed ? ' bounty' : ''}`}>{e.cardId === run.bounty && !run.bountyClaimed ? '★ ' : ''}{e.beaten ? '✓ ' : ''}◆{c.costNow(c.me, e)}</span>
              </Placed>
            );
          })}
          {shades.map((o) => {
            const { spot, width } = placed[`p${o.seat}`];
            return (
              <Placed key={`p${o.seat}`} spot={spot} width={width} className="player-shade" onClick={() => setSel({ kind: 'shade', seat: o.seat })} title="">
                <ShadeImg look={o.look ?? lookFor(o.seat)} />
                <span className="shade-name">{o.name}</span>
              </Placed>
            );
          })}
          {vanishing.map((v) => <ShadeVanish key={v.id} v={v} />)}
          {trans && <ScenePan key={trans.n} from={trans.from} to={trans.to} dir={trans.dir} />}
        </div>
        {shadeSel && shades.includes(shadeSel) && <ChallengePanel c={c} target={shadeSel} onClose={() => setSel(null)} onChallenge={challenge} />}
        {enc && <CreaturePanel c={c} e={enc} onClose={() => setSel(null)} onBattle={battleCreature} />}
        {sel?.kind === 'scenario' && !pending && <ScenarioPanel c={c} idx={sel.idx} onClose={() => setSel(null)} />}
        {pending?.kind === 'spellChoice' && (
          <div className="modal-backdrop">
            <div className="modal spell-choice">
              <h2>Choose a spell to add to your deck</h2>
              <div className="draft-grid">
                {pending.options.map((id) => <button key={id} className="draft-card" onClick={() => c.pickSpell(c.me, id)}><CardImg card={getCard(id)} /></button>)}
              </div>
            </div>
          </div>
        )}
        {run.done && !pending && !sel && <RecallNotice c={c} />}
        <JourneyToast lines={run.log} />
        {pending?.kind === 'purge' && (
          <div className="modal-backdrop">
            <div className="modal">
              <h2>Remove a card from your deck</h2>
              <p className="muted small">Click a card to remove one copy of it.</p>
              <div className="remove-list"><DeckList cards={p.deck} onPick={(id) => c.removeCard(c.me, id)} /></div>
            </div>
          </div>
        )}
      </div>
      <div className="explore-side">
        <div className="panel">
          <div className="panel-head"><h2>Soul energy</h2><span className="soul-num">{p.soul}</span></div>
          <div className="soul-pips">{Array.from({ length: Math.max(START_SOUL, p.soul) }, (_, k) => <span key={k} className={k < p.soul ? 'pip on' : 'pip'} />)}</div>
          <div className="stat-row"><span>Empowerments</span><b className="gold">{p.skill}</b></div>
          {run.bounty && <div className={`bounty-row${run.bountyClaimed ? ' claimed' : ''}`} title="Beat or bind it this run for +2 empowerment">★ Bounty: {getCard(run.bounty).name} {run.bountyClaimed ? '· claimed' : '· +2'}</div>}
          {run.debuffs.map((d) => <div key={d} className="debuff" title={DEBUFFS[d].text}>☠ {DEBUFFS[d].name}: <span className="small">{DEBUFFS[d].text}</span></div>)}
          {p.drainedNext && <div className="debuff">☠ Drained: <span className="small">{DEBUFFS.drained.text}</span></div>}
          {!run.done && <button className="btn small ghost" disabled={!!pending} onClick={() => c.returnHome(0)}>Return to the Acropolis early</button>}
        </div>
        <div className="panel run-log">
          <div className="panel-head"><h2>Journey</h2><span className="muted small">{p.deck.length} cards owned</span></div>
          <ul>{[...run.log].reverse().map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}

// ───────────── Other players in the wilds ─────────────
/** Where other players' shades stand: along the foreground, clear of the exits. */
const SHADE_SPOTS: Spot[] = [22, 78, 36, 64, 50, 13, 87, 29].map((x) => ({ x, y: 97, scale: 1, depth: 190, layer: null }));
/** A shade stands as tall as a medium husk (the character art is 78×128). */
const SHADE_H = (BODY_HEIGHT.medium / SCENE_H) * 100, SHADE_W = ((BODY_HEIGHT.medium * 78) / 128 / SCENE_W) * 100;
/** How long a departing shade's mist lingers (matches .shade-vanish in campaign.css). */
const VANISH_MS = 2100;
type Vanish = { id: number; name: string; look: Look; spot: Spot; x: number; width: number; dir: Exit | 'home' };

function ShadeImg({ look }: { look: Look }) {
  const src = useCharacter(look, true);
  return src ? <img className="sprite shade-sprite" src={src} alt="" /> : <span className="shade-sprite blank" />;
}
/** A shade dissolving into purple mist, a trail drifting off the way its player went (or rising, if they went home). */
function ShadeVanish({ v }: { v: Vanish }) {
  const src = useCharacter(v.look, true);
  return (
    <div className={`shade-vanish to-${v.dir}`} style={{ left: `${v.x}%`, bottom: `${100 - v.spot.y}%`, width: `${v.width}%`, zIndex: zFor(v.spot) }}>
      {src && <img className="sprite shade-sprite" src={src} alt="" />}
      <span className="mist-puff" />
      {Array.from({ length: 10 }, (_, k) => <span key={k} className="mist-wisp" style={{ '--k': (k + 2) / 11, '--j': ((k * 37) % 11) / 10 - 0.5, animationDelay: `${k * 45}ms` } as React.CSSProperties} />)}
    </div>
  );
}

/** Challenge another player's shade: a bot plays their deck, and they're never interrupted. Win: empowerment. */
function ChallengePanel({ c, target, onClose, onChallenge }: { c: Campaign; target: CPlayer; onClose: () => void; onChallenge: (seat: number, wager: number) => void }) {
  const p = c.human;
  const look = target.look ?? lookFor(target.seat);
  const img = useCharacter(look, true);
  const max = Math.max(CHALLENGE_RATE, p.soul);
  const [wager, setWager] = useState(Math.min(p.soul, CHALLENGE_RATE * 2) >= CHALLENGE_RATE ? Math.min(p.soul, CHALLENGE_RATE * 2) : CHALLENGE_RATE);
  const gain = challengeGain(wager);
  const why = c.cannotChallenge(c.me, target.seat, wager);
  const war = c.knows(p, 'warbinding') && !p.run?.warUsed;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal challenge-panel" onClick={(ev) => ev.stopPropagation()}>
        <div className="challenge-shade">{img && <img src={img} alt="" />}</div>
        <div className="challenge-body">
          <h2 className="shade-title">{target.name}</h2>
          <p className="muted small">Their shade wanders here. Challenge it: a bot plays {target.name}'s deck, and they carry on exploring undisturbed.</p>
          <label className="wager">Wager
            <input type="range" min={CHALLENGE_RATE} max={max} step={CHALLENGE_RATE} value={Math.min(wager, max)} disabled={p.soul < CHALLENGE_RATE} onChange={(ev) => setWager(+ev.target.value)} /> <b>{wager}</b> soul
          </label>
          <div className="wager-math">
            <span>Win: <b className="gold">+{gain} empowerment{gain === 1 ? '' : 's'}</b> (2 soul: +1, every 2 more: +2), and keep your soul</span>
            <span>Lose: {war ? 'nothing (War Binding)' : `−${wager} soul`}</span>
          </div>
          <div className="setup-actions">
            <button className="btn danger" disabled={!!why} onClick={() => onChallenge(target.seat, wager)}>Challenge · {wager} soul</button>
            <button className="btn ghost" onClick={onClose}>Leave them be</button>
          </div>
          {why && <span className="small bad">{why}</span>}
        </div>
      </div>
    </div>
  );
}

function CreaturePanel({ c, e, onClose, onBattle }: { c: Campaign; e: Encounter; onClose: () => void; onBattle: (e: Encounter, wager: number) => void }) {
  const p = c.human;
  const card = getCard(e.cardId);
  const cost = c.costNow(c.me, e);
  const [wager, setWager] = useState(Math.max(1, Math.min(p.soul, cost)));
  const after = Math.max(0, cost - wager * WAGER_DISCOUNT);
  const ready = c.canFight(c.me);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal creature-panel" onClick={(ev) => ev.stopPropagation()}>
        <CardImg card={card} className="creature-card" />
        <div className="creature-panel-body">
          <div className="choice">
            <h3>Bind</h3>
            <button className="btn primary" disabled={cost > p.soul} onClick={() => { c.bind(c.me, e.key); onClose(); }}>Bind · {cost} soul</button>
          </div>
          {!e.fought && (
            <div className="choice">
              <h3>Wager</h3>
              <label className="wager">
                <input type="range" min={1} max={Math.max(1, Math.min(p.soul, cost))} value={wager} disabled={p.soul < 1} onChange={(ev) => setWager(+ev.target.value)} /> <b>{wager}</b>
              </label>
              <div className="wager-math"><span>Win: <b className="gold">+1 empowerment</b>, keep your soul, bind for <b>{after}</b></span><span>Lose: {c.knows(p, 'warbinding') && !p.run?.warUsed ? 'nothing (War Binding)' : `−${wager} soul`}</span></div>
              <button className="btn danger" disabled={p.soul < 1 || !ready} onClick={() => onBattle(e, wager)}>Battle · {wager} soul</button>
              {!ready && <span className="small bad">Your deck is empty. Add cards with the Deck button.</span>}
            </div>
          )}
          <button className="btn ghost" onClick={onClose}>Leave</button>
        </div>
      </div>
    </div>
  );
}

/** The newest line of the journey (a binding, a battle's outcome, a reward) pops up over the scene for a moment. */
function JourneyToast({ lines }: { lines: string[] }) {
  const [shown, setShown] = useState<{ text: string; n: number } | null>(null);
  const count = useRef(lines.length);
  useEffect(() => {
    if (lines.length <= count.current) { count.current = lines.length; return; }
    count.current = lines.length;
    const text = lines[lines.length - 1];
    setShown((s) => ({ text, n: (s?.n ?? 0) + 1 }));
    // Each result has its sound: a binding, a gain, a loss (travel has its own, in Explore).
    if (/^You bind/.test(text) || /Bounty claimed/.test(text)) sfx('bind');
    else if (/lose|lost|beats you|drain|hex|weary/i.test(text)) sfx('loss');
    else if (/defeat|empower|\+\d|gain|learn|add/i.test(text) && !/follow the path|return to/i.test(text)) sfx('gain');
    const t = setTimeout(() => setShown(null), 3600);
    return () => clearTimeout(t);
  }, [lines.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!shown) return null;
  const good = /bind|defeat|empower|\+\d|gain|learn|add/i.test(shown.text), bad = /lose|lost|beats you|drain|hex|weary|spent/i.test(shown.text);
  return <div key={shown.n} className={`journey-toast${good ? ' good' : bad ? ' bad' : ''}`}>{shown.text}</div>;
}

/**
 * The run is over (soul energy spent): once any result has been seen, the soul is recalled to the Acropolis.
 * A short beat first, so the last thing that happened can sink in.
 */
function RecallNotice({ c }: { c: Campaign }) {
  const run = c.human.run!;
  const soul = useCharacter(playerLook(), true);
  const [show, setShow] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setShow(true); sfx('recall'); }, 900); return () => clearTimeout(t); }, []);
  if (!show) return null;
  const tally = [
    run.bound.length && `${run.bound.length} husk${run.bound.length > 1 ? 's' : ''} bound`,
    run.gained.length && `${run.gained.length} spell${run.gained.length > 1 ? 's' : ''} found`,
    (run.lost.length + run.removed.length) && `${run.lost.length + run.removed.length} card${run.lost.length + run.removed.length > 1 ? 's' : ''} lost`,
  ].filter(Boolean) as string[];
  return (
    <div className="modal-backdrop recall-backdrop">
      <div className="modal recall">
        {soul && <img className="recall-soul" src={soul} alt="" />}
        <h2>Your soul is spent</h2>
        <p>The last of your soul energy fades. Your soul is recalled to the Acropolis, where your body waits to duel.</p>
        {tally.length > 0 && <p className="muted small">This run: {tally.join(' · ')}.</p>}
        <div className="setup-actions"><button className="btn primary" onClick={() => c.recall(0)}>Return to the Acropolis</button></div>
      </div>
    </div>
  );
}

function ScenarioPanel({ c, idx, onClose }: { c: Campaign; idx: number; onClose: () => void }) {
  const p = c.human;
  const run = p.run!;
  const slot = run.scenes[run.scene].scenarios[idx];
  const def = getScenario(slot.id);
  const k = def.kind;
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [stake, setStake] = useState(Math.min(2, p.soul));
  const go = (o: EngageOpts = {}) => setResult(c.engage(c.me, idx, o));
  const why = (o: EngageOpts = {}) => c.canEngage(c.me, idx, o);
  const Rewards = ({ list }: { list: Parameters<typeof describeReward>[0][] }) => <span>{list.map(describeReward).join(', ')}</span>;

  let body: React.ReactNode = null;
  if (result || slot.done) {
    body = (
      <div className="scenario-result">
        {result?.revealed && <CardImg card={getCard(result.revealed)} className="revealed" />}
        <p className={result?.won === false ? 'bad' : 'feature-outcome'}>{result ? [result.text, ...result.lines].join(' ') : slot.result}</p>
      </div>
    );
  } else if (k.t === 'shrine') {
    body = <button className="btn primary" disabled={!!why()} onClick={() => go()}>Offer {k.cost} soul</button>;
  } else if (k.t === 'search') {
    body = <button className="btn primary" disabled={!!why()} onClick={() => go()}>Search it ({k.cost} soul)</button>;
  } else if (k.t === 'gamble') {
    body = (
      <div className="choice">
        <label className="wager">Stake <input type="range" min={1} max={Math.max(1, p.soul)} value={stake} onChange={(e) => setStake(+e.target.value)} /> <b>{stake}</b></label>
        <p className="small muted">About a {Math.round(k.odds * 100)}% chance to win back double. Otherwise the stake is lost.</p>
        <button className="btn danger" disabled={!!why({ stake })} onClick={() => go({ stake })}>Stake {stake} soul</button>
      </div>
    );
  } else if (k.t === 'trial') {
    const mine = [...new Set(p.deck.filter((id) => schoolSpells(k.school).includes(id)))];
    body = (
      <div className="choice">
        <p>Needs a <b>{SCHOOLS[k.school].name}</b> spell in your deck (it isn't used up). Costs {k.cost} soul. Reward: <Rewards list={k.win} />.</p>
        {mine.length ? mine.map((id) => <button key={id} className="btn primary" disabled={!!why({ spell: id })} onClick={() => go({ spell: id })}>Use {getCard(id).name}</button>)
          : <p className="muted small">You have no {SCHOOLS[k.school].name} spells. ({schoolSpells(k.school).map((id) => getCard(id).name).join(', ')})</p>}
        <button className="btn danger" disabled={!!why({ force: true })} onClick={() => go({ force: true })}>Force it ({Math.round(k.forceChance * 100)}% chance; failure: <Rewards list={k.fail} />)</button>
      </div>
    );
  } else if (k.t === 'champion') {
    body = (
      <div className="choice">
        <p>Choose a husk from your deck to fight a husk revealed from {regionName(def.region)}{k.bonus ? ` (it gets +${k.bonus} power)` : ''}.
          Equal or higher power wins: <Rewards list={k.win} />. <span className="bad">Lose and your husk is gone from your deck.</span> Costs {k.cost} soul.</p>
        <div className="remove-list"><DeckList cards={p.deck} filter={(id) => getCard(id).type === 'creature'} onPick={(id) => !why({ creature: id }) && go({ creature: id })} /></div>
      </div>
    );
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal scenario-panel" onClick={(ev) => ev.stopPropagation()}>
        <div className="scenario-head">
          <Sprite src={`sprites/${def.id}.png`} fallback={<span className="scenario-icon">{KIND_ICON[k.t]}</span>} />
          <div><h2>{def.name}</h2><p>{def.intro}</p></div>
        </div>
        {body}
        {!result && !slot.done && why() && k.t !== 'trial' && k.t !== 'champion' && k.t !== 'gamble' && <p className="small bad">{why()}</p>}
        <div className="setup-actions"><button className="btn ghost" onClick={onClose}>{result || slot.done ? 'Continue' : 'Leave it'}</button></div>
      </div>
    </div>
  );
}

// ───────────── Deck building before a champion match ─────────────
/** A clock counting down to a local time (online timers). */
export function Countdown({ until, label }: { until: number; label: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  return <span className={`countdown${left <= 15 ? ' urgent' : ''}`} title={label}>⏳ {label} {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>;
}
/**
 * Home from your run: build your deck for the coming champion match. While others are still out there's no hurry;
 * once the last soul is home, the clock starts (online: 5 minutes).
 */
function PrepView({ c }: { c: Campaign }) {
  // Solo: the bots go out while you build (online the server sends them).
  useEffect(() => { if (c.s.phase === 'prep') void c.runBots(); }, [c, c.s.phase]);
  const run = c.human.run;
  const stillOut = c.humans.filter((p) => !p.recalled && p.seat !== c.me).map((p) => p.name);
  const notReady = c.humans.filter((p) => !p.ready && p.seat !== c.me).map((p) => p.name);
  const names = (ids: string[]) => ids.map((id) => getCard(id).name).join(', ');
  const finals = c.s.prepFor === 'finals' && c.s.phase === 'prep';
  return (
    <div className="prep">
      <div className="panel prep-head">
        <h2>{finals ? 'Prepare for the standoff' : 'Prepare for the champion duel'}</h2>
        {run && !finals && (
          <p className="small muted">This run: bound {run.bound.length ? names(run.bound) : 'nothing'}; found {run.gained.length ? names(run.gained) : 'nothing'}{run.lost.length ? `; lost ${names(run.lost)}` : ''}.</p>
        )}
        <p className="muted">
          {stillOut.length ? `${stillOut.join(', ')} ${stillOut.length > 1 ? 'are' : 'is'} still out in the wilds: take your time.`
            : c.human.ready ? (notReady.length ? `Ready. Waiting for ${notReady.join(', ')}…` : 'Ready. The others are on their way back…')
            : 'Everyone is home. Finish your deck.'}
          {' '}{c.timer && <Countdown until={c.timer.until} label={c.timer.label} />}
        </p>
        <WatchList c={c} />
      </div>
      {!c.human.ready && <DeckEditor c={c} onDone={() => c.finishBuild()} doneLabel="Ready" />}
    </div>
  );
}

// ───────────── Waiting for the bots (older saves) ─────────────
function Others({ c }: { c: Campaign }) {
  const [who, setWho] = useState<string>('');
  useEffect(() => { if (c.s.phase === 'others') void c.runBots((seat) => setWho(c.player(seat).name)); }, [c, c.s.phase]);
  const stillOut = c.humans.filter((p) => !p.recalled && p.seat !== c.me).map((p) => p.name);
  const run = c.human.run!;
  const names = (ids: string[]) => ids.map((id) => getCard(id).name).join(', ');
  return (
    <div className="panel others">
      <h2>Your soul returns to the Acropolis</h2>
      <ul className="run-summary">
        <li>Bound: {run.bound.length ? names(run.bound) : 'nothing'}</li>
        <li>Found: {run.gained.length ? names(run.gained) : 'nothing'}</li>
        {run.removed.length > 0 && <li>Shed: {names(run.removed)}</li>}
        {run.lost.length > 0 && <li className="bad">Lost: {names(run.lost)}</li>}
        <li>Empowerments: {c.human.skill}</li>
      </ul>
      <p className="muted">{stillOut.length ? `${stillOut.join(', ')} ${stillOut.length > 1 ? 'are' : 'is'} still out in the wilds…` : who ? `${who}'s soul is still exploring…` : 'Waiting for the others…'}</p>
    </div>
  );
}

// ───────────── Duels and the standoff ─────────────
function Duels({ c, fight }: { c: Campaign; fight: Fight }) {
  const finals = c.s.phase === 'finals';
  const list = finals ? c.s.bracket : c.s.duels;
  const mine = c.humanDuel(list);
  const online = !!isOnline(c);
  const [simming, setSimming] = useState(false);
  const pending = list.some((d) => d.winner === null && !d.human && d.b !== null);
  const done = list.every((d) => d.winner !== null && (!finals || d.winner !== 'draw'));

  useEffect(() => {
    if (!pending || simming) return;
    setSimming(true);
    void c.simulateDuels(list).then(() => setSimming(false));
  }, [list, pending]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = (d: Duel) => {
    const opp = c.player(c.opponentOf(d));
    const duelists = { left: characterUrl(playerLook()), right: characterUrl(opp.look ?? lookFor(opp.seat)) };
    fight(c.deckFor(opp.seat), opp.name, `${finals ? 'Standoff' : `Round ${c.s.round} duel`} vs ${opp.name}`, (w) => {
      if (finals && w === 'draw') return; // a standoff can't end in a draw: fight again
      c.recordHumanDuel(list, w === 'draw' ? 'draw' : w === 0 ? c.me : opp.seat);
    }, undefined, duelists);
  };

  // Only your own pairing is shown: you and your opponent facing off in the Acropolis.
  const yours = list.find((d) => d.a === c.me || d.b === c.me);
  const oppSeat = yours && yours.b !== null ? (yours.a === c.me ? yours.b : yours.a) : null;
  const opp = oppSeat !== null ? c.player(oppSeat) : null;
  const result = yours && yours.winner !== null && opp ? (yours.winner === 'draw' ? 'draw' : yours.winner === c.me ? 'won' : 'lost') : null;
  return (
    <div className="duel-lobby">
      <img className="duel-lobby-bg" src="front/landing.png" alt="" />
      <div className="duel-lobby-vignette" />
      <h2 className="duel-lobby-title">{finals ? 'Standoff for the crown' : `Round ${c.s.round}: duel in the Acropolis`}</h2>
      <div className={`faceoff${opp ? '' : ' alone'}`}>
        <Duelist look={playerLook()} name={loadProfile()?.name ?? 'You'} champ={c.human.champ} side="left" outcome={result === 'won' ? 'win' : result === 'lost' ? 'lose' : undefined} />
        {opp && <div className="faceoff-vs">VS</div>}
        {opp && <Duelist look={opp.look ?? lookFor(opp.seat)} name={opp.name} champ={opp.champ} side="right" outcome={result === 'lost' ? 'win' : result === 'won' ? 'lose' : undefined} />}
      </div>
      <div className="duel-lobby-foot">
        {result && <p className={`faceoff-result ${result}`}>{result === 'won' ? 'Victory' : result === 'lost' ? 'Defeat' : 'A draw'}</p>}
        {!opp && <p className="muted">{finals ? 'The standoff goes on without you.' : 'No opponent this round: you rest while the others duel.'}</p>}
        {mine && online && <span className="muted">Your duel is about to begin…</span>}
        {mine && !online && <button className="btn primary" disabled={!c.deckReady(c.me)} onClick={() => play(mine)}>Begin the duel</button>}
        {mine && !c.deckReady(c.me) && <span className="bad small">Your deck needs {Math.min(DECK_SIZE, c.human.deck.length)} cards. Use the Deck button above.</span>}
        {!mine && done && !online && <button className="btn primary" onClick={() => (finals ? c.finishBracketRound() : c.finishDuels())}>Continue</button>}
        {!mine && done && online && <span className="muted">The next round begins…</span>}
        {!mine && !done && <span className="muted">The other duels are still being fought…</span>}
        <WatchList c={c} />
      </div>
    </div>
  );
}

/**
 * Other players' matches you can watch (online): once your deck is ready for the champion match, or once your own
 * duel is over. Bot-only duels are decided at once, so there's nothing of theirs to watch.
 */
function WatchList({ c }: { c: Campaign }) {
  if (!isOnline(c) || !c.watch || !c.live.length || !c.canSpectate()) return null;
  return (
    <div className="watch-list">
      <span className="muted small">Being fought now:</span>
      {c.live.map((m) => (
        <button key={m.id} className="btn small" title={m.title} onClick={() => c.watch!(m.id)}>Watch {m.names[0]} vs {m.names[1]}</button>
      ))}
    </div>
  );
}

/** One side of the face-off: a Soul Mage on the plaza, name and champion points beneath. */
function Duelist({ look, name, champ, side, outcome }: { look: Look; name: string; champ: number; side: 'left' | 'right'; outcome?: 'win' | 'lose' }) {
  const sprite = useCharacter(look);
  return (
    <div className={`faceoff-side ${side}${outcome ? ` ${outcome}` : ''}`}>
      <div className="faceoff-figure">{sprite && <img src={sprite} alt={name} draggable={false} />}</div>
      <div className="faceoff-name">{name}</div>
      <div className="faceoff-champ" title="Champion points">{Array.from({ length: CHAMPION_POINTS }, (_, k) => <i key={k} className={k < champ ? 'on' : ''} />)}</div>
    </div>
  );
}

function Standings({ c }: { c: Campaign }) {
  const rows = useMemo(() => [...c.s.players].sort((a, b) => b.champ - a.champ), [c.s.players, c.s.round, c.s.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="panel standings">
      <div className="panel-head"><h2>Champions' tally</h2></div>
      <table>
        <tbody>
          {rows.map((p: CPlayer) => (
            <tr key={p.seat} className={p.human ? 'mine' : ''}>
              <td>{p.name}</td>
              <td><span className="pips">{Array.from({ length: CHAMPION_POINTS }, (_, k) => <span key={k} className={k < p.champ ? 'pip on' : 'pip'} />)}</span></td>
              <td className="muted small">{p.deck.length} cards{p.run ? ` · ${regionName(WORLD[p.run.scene].region).replace('The ', '')}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────── Champion ─────────────
/** A pack's art; packs without art yet show a framed placeholder in the set's colour. */
function PackImg({ set, className = '' }: { set: PackSet; className?: string }) {
  const [ok, setOk] = useState(true);
  return ok ? <img className={`pack-img ${className}`} src={`packs/${set}.png`} alt="" draggable={false} onError={() => setOk(false)} />
    : <div className={`pack-img pack-fallback ${className}`} style={{ ['--tint' as string]: set === 'Basics' ? '#5a4a78' : REGION_INFO[set].tint }}><span>{PACK_SET_NAMES[set]}</span></div>;
}

/** Prize packs: pick a set, watch it open, and the cards join your permanent collection. */
function Reward({ c }: { c: Campaign }) {
  const champ = c.s.champion === c.me;
  const pr = c.human.prizes ?? c.s.prizes ?? { left: 0, opened: [] };
  const doneHere = !!c.human.prizesDone;
  const [opening, setOpening] = useState<{ pack: OpenedPack; n: number; revealed: boolean } | null>(null);
  const busy = !!opening && !opening.revealed;
  const open = (set: PackSet) => { if (busy) return; const pack = c.openPrize(set); if (pack) setOpening((o) => ({ pack, n: (o?.n ?? 0) + 1, revealed: false })); };
  // Online, the server opens the pack: show it opening when it arrives.
  const shown = useRef(pr.opened.length);
  useEffect(() => {
    if (pr.opened.length <= shown.current) return;
    shown.current = pr.opened.length;
    if (isOnline(c)) { const pack = pr.opened[pr.opened.length - 1]; setOpening((o) => ({ pack, n: (o?.n ?? 0) + 1, revealed: false })); }
  }, [pr.opened.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = pr.left + pr.opened.length;
  return (
    <div className="panel reward">
      <h2>{champ ? 'You are Champion of the Acropolis' : 'The tournament is over'}</h2>
      <p>{champ ? `Choose ${total} prize packs to open.` : `You earned ${total} prize pack${total === 1 ? '' : 's'}, one for each champion point.`} Every card you open joins your permanent collection for the Deck Builder.</p>
      {opening && (
        <PackOpening key={opening.n} pack={opening.pack} packImg={(cls) => <PackImg set={opening.pack.set} className={cls} />}
          onRevealed={() => setOpening((o) => o && { ...o, revealed: true })} />
      )}
      {pr.left > 0 ? (
        <>
          <div className="pack-shelf">
            {PACK_SETS.map((set) => (
              <button key={set} className="pack-choice" disabled={busy} onClick={() => open(set)} title={PACK_SET_NAMES[set]}>
                <PackImg set={set} />
              </button>
            ))}
          </div>
        </>
      ) : (
        doneHere
          ? <p className="muted">Waiting for {c.humans.filter((p) => !p.prizesDone).map((p) => p.name).join(', ')} to open their packs…</p>
          : <div className="setup-actions"><button className="btn primary" disabled={busy} onClick={() => c.finishPrizes()}>Continue</button></div>
      )}
    </div>
  );
}

function Over({ c, onNew }: { c: Campaign; onNew: () => void }) {
  const champ = c.player(c.s.champion!);
  return (
    <div className="panel over">
      <h2>{champ.seat === c.me ? 'Victory' : `${champ.name} is Champion`}</h2>
      {!!(c.human.prizes ?? c.s.prizes)?.opened.length && (
        <>
          <p>Added to your permanent collection:</p>
          <div className="prize-summary">
            {(c.human.prizes ?? c.s.prizes)!.opened.flatMap((pk, n) => pk.cards.map((id, k) => <CardImg key={`${n}-${k}`} card={getCard(id)} className={pk.rares.includes(k) ? 'rare' : ''} />))}
          </div>
        </>
      )}
      <div className="setup-actions"><button className="btn primary" onClick={onNew}>New game</button></div>
    </div>
  );
}
