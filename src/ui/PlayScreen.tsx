import { useState } from 'react';
import { BotAgent } from '../game/bot';
import { CHALLENGE_DECKS, type DeckList, PRESET_DECKS, validateDeck } from '../game/decks';
import { getCard } from '../game/cards';
import { Game, WIN_POINTS } from '../game/engine';
import type { PlayerId } from '../game/types';
import { HumanAgent, Match } from './Match';
import { RulesPanel } from './Rules';
import { loadCareer, recordDuel } from '../campaign/campaign';
import { OnlineLobby } from './OnlineLobby';
import { useOnline } from '../net/client';

/** Duels already counted in your record. */
const recorded = new WeakSet<Game>();

export function PlayScreen({ decks, onMatchChange, onEditDecks }: { decks: DeckList[]; onMatchChange: (b: boolean) => void; onEditDecks: () => void }) {
  const legal = decks.filter((d) => validateDeck(d.cards).length === 0);
  const [mine, setMine] = useState(legal[0]?.id ?? '');
  const [theirs, setTheirs] = useState('random');
  const [first, setFirst] = useState<'random' | 'me' | 'bot'>('random');
  const [game, setGame] = useState<Game | null>(null);
  const [last, setLast] = useState<{ my: DeckList; bot: DeckList } | null>(null);
  const [beaten, setBeaten] = useState(() => new Set(loadCareer().challenges ?? []));
  const [matchId, setMatchId] = useState(0);
  const online = useOnline();
  const [mode, setMode] = useState<'bot' | 'online'>(online.game ? 'online' : 'bot');

  const start = (my: DeckList, bot: DeckList) => {
    const seed = Math.floor(Math.random() * 2 ** 31);
    const f: PlayerId = first === 'me' ? 0 : first === 'bot' ? 1 : (Math.random() < 0.5 ? 0 : 1);
    const g = Game.create({ decks: [my.cards, bot.cards], names: ['You', bot.challenge ? bot.name : `Bot (${bot.name})`], seed, first: f }, [new HumanAgent(), new BotAgent()], 280);
    g.paceFor = [1, 1.8]; // bot (player 1) turns play out slower so you can follow them
    if (import.meta.env.DEV) (window as unknown as { __hollow: Game }).__hollow = g; // dev-only: inspect/drive the match from the console
    setLast({ my, bot });
    setMatchId((n) => n + 1);
    setGame(g);
    onMatchChange(true);
    void g.startAction();
  };
  const begin = () => {
    const my = legal.find((d) => d.id === mine);
    if (!my) return;
    const bot = theirs === 'random' ? PRESET_DECKS[Math.floor(Math.random() * PRESET_DECKS.length)] : legal.find((d) => d.id === theirs)!;
    start(my, bot);
  };
  /** Count each finished duel once (a conceded one is a loss) in your record. */
  const record = () => {
    if (!game || recorded.has(game) || game.s.winner === null) return;
    recorded.add(game);
    recordDuel(game.s.winner === 0 ? 'won' : game.s.winner === 1 ? 'lost' : 'drawn', last?.bot.challenge ? last.bot.id : undefined);
    setBeaten(new Set(loadCareer().challenges ?? []));
  };
  const exit = () => { record(); setGame(null); onMatchChange(false); };

  if (game) return <Match key={matchId} game={game} onExit={exit} onRematch={() => { record(); if (last) start(last.my, last.bot); }} />;

  const tabs = (
    <div className="seg duel-mode">
      <button className={mode === 'bot' ? 'on' : ''} onClick={() => setMode('bot')}>Vs bot</button>
      <button className={mode === 'online' ? 'on' : ''} onClick={() => setMode('online')}>Online</button>
    </div>
  );
  // An online match fills the screen like any other; the lobby sits in the page with the tabs.
  if (mode === 'online' && online.game) return <OnlineLobby decks={decks} onMatchChange={onMatchChange} />;
  if (mode === 'online') return <div className="page setup online-page">{tabs}<OnlineLobby decks={decks} onMatchChange={onMatchChange} /><RulesPanel /></div>;

  return (
    <div className="page setup">
      {tabs}
      <div className="setup-col">
      <div className="setup-card panel">
        <h1>Constructed Match</h1>
        <p className="muted">Pick your deck and challenge the bot. {WIN_POINTS === 1 ? 'The first husk to cross the enemy back row into the Kill Zone wins.' : `First to break into the enemy Kill Zone ${WIN_POINTS} times wins.`}</p>
        {!legal.length && <p className="bad">You have no legal decks yet.</p>}
        <label className="field">Your deck
          <select value={mine} onChange={(e) => setMine(e.target.value)}>
            {legal.map((d) => <option key={d.id} value={d.id}>{d.name}{d.preset ? ' (starter)' : ''}</option>)}
          </select>
        </label>
        <label className="field">Bot deck
          <select value={theirs} onChange={(e) => setTheirs(e.target.value)}>
            <option value="random">Random starter deck</option>
            {legal.map((d) => <option key={d.id} value={d.id}>{d.name}{d.preset ? ' (starter)' : ''}</option>)}
          </select>
        </label>
        <div className="field">Who goes first
          <div className="seg">
            {(['random', 'me', 'bot'] as const).map((k) => (
              <button key={k} className={first === k ? 'on' : ''} onClick={() => setFirst(k)}>{k === 'random' ? 'Coin flip' : k === 'me' ? 'Me' : 'Bot'}</button>
            ))}
          </div>
        </div>
        <div className="setup-actions">
          <button className="btn primary" disabled={!mine} onClick={begin}>Start match</button>
          <button className="btn ghost" onClick={onEditDecks}>Edit decks</button>
        </div>
      </div>
      <div className="challenge-panel panel">
        <h2>Challenge bots</h2>
        <p className="muted small">The strongest decks in the game, each built around one plan. Beat them with your deck above.</p>
        {CHALLENGE_DECKS.map((d) => (
          <div key={d.id} className={`challenge-row${beaten.has(d.id) ? ' beaten' : ''}`}>
            <img className="challenge-art" src={getCard(d.signature!).img} alt="" />
            <div className="challenge-text">
              <b>{d.name}</b>{beaten.has(d.id) && <span className="challenge-beaten">✓ Beaten</span>}
              <span className="muted small">{d.blurb}</span>
            </div>
            <button className="btn" disabled={!mine} onClick={() => { const my = legal.find((x) => x.id === mine); if (my) start(my, d); }}>Fight</button>
          </div>
        ))}
      </div>
      </div>
      <RulesPanel />
    </div>
  );
}

