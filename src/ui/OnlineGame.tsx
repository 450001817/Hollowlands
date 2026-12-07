import { useEffect, useState } from 'react';
import { DEFAULT_LOOK, loadProfile } from '../campaign/profile';
import { connection, useOnline } from '../net/client';
import type { OnlineCampaign } from '../net/online-campaign';
import { CampaignBody, useRegionTheme } from './CampaignScreen';
import { WORLD } from '../campaign/world';
import { characterUrl, useCharacter } from './character';
import { useMusic, type MusicPlace } from './music';
import { Match } from './Match';
import type { Look } from '../campaign/profile';

const connect = () => { const p = loadProfile(); connection.connect(p?.name ?? 'Nameless', p?.look ?? DEFAULT_LOOK); };

/** Follow an online game's changes (the server sends a new view after every move). */
function useOnlineCampaign(c: OnlineCampaign | null) {
  const [, setV] = useState(0);
  useEffect(() => (c ? c.subscribe(() => setV((v) => v + 1)) : undefined), [c]);
}

/** An online game: the lobby while players gather, then the game (and its battles) as the server runs it. */
export function OnlineGameScreen({ onMatchChange, resume }: { onMatchChange: (b: boolean) => void; resume?: boolean }) {
  const on = useOnline();
  const c = on.campaign;
  // Your saved solo game (signed in): ask the server to pick it up.
  useEffect(() => { if (resume && !connection.hasGame()) connection.resumeSolo(); }, [resume]);
  // During a battle the game screen is hidden, so other players' moves needn't redraw the battle.
  useOnlineCampaign(on.game ? null : c);
  useEffect(() => { if (on.status === 'offline') connect(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const inMatch = !!on.game;
  useEffect(() => { onMatchChange(inMatch); }, [inMatch]); // eslint-disable-line react-hooks/exhaustive-deps
  // The look and music of where you are: a battle's region, or your run's.
  const exploring = c && c.s.phase === 'explore' && c.human.run && !c.human.recalled ? WORLD[c.human.run.scene].region : undefined;
  const theme = (on.game ? on.matchInfo?.theme : exploring) as MusicPlace | undefined;
  useRegionTheme(theme as never);
  useMusic(exploring && !on.game ? 'explore' : 'acropolis', exploring ?? 'Acropolis');

  if (on.game) {
    // In the wilds you fight as a soul: against a wild husk, or another player's shade.
    const souls = !!on.matchInfo?.souls;
    const wild = !!on.matchInfo?.oppSprite || souls;
    return (
      <Match key={on.game.s.players[1].name + on.game.s.first} game={on.game} title={on.matchInfo?.title ?? `${on.game.s.players[0].name} vs ${on.game.s.players[1].name}`}
        musicPlace={(on.matchInfo?.theme as MusicPlace | undefined) ?? 'Acropolis'}
        duelists={{ left: on.you ? characterUrl(on.you.look, wild) : undefined, right: on.matchInfo?.oppSprite ?? (on.opp ? characterUrl(on.opp.look, souls) : undefined) }}
        onExit={() => connection.leaveMatch()} />
    );
  }
  // Watching another player's match (your own deck is ready, or your duel is over).
  const w = on.watching;
  if (c && w?.game) {
    return (
      <Match key={w.matchId} game={w.game} spectating title={`Watching · ${w.title ?? `${w.game.s.players[0].name} vs ${w.game.s.players[1].name}`}`}
        musicPlace={(w.theme as MusicPlace | undefined) ?? 'Acropolis'}
        duelists={{ left: characterUrl(w.looks[0], !!w.oppSprite || !!w.souls), right: w.oppSprite ?? characterUrl(w.looks[1], !!w.souls) }}
        onExit={() => connection.stopWatching()} />
    );
  }
  if (c) {
    return (
      <>
        {c.absent && <div className="online-banner bad">You were away too long, so a bot has taken your seat. You can watch the rest of the game.</div>}
        {on.status !== 'online' && <div className="online-banner">{on.error ?? 'Reconnecting to the server…'}</div>}
        <CampaignBody c={c} fight={() => {}} quit={() => connection.leaveGame()} onNew={() => connection.leaveGame()} />
      </>
    );
  }
  if (on.lobby) return <GameLobbyView />;
  return <div className="page setup single"><div className="setup-card panel"><p className="muted">{on.status === 'online' ? 'Returning to your game…' : 'Connecting to the server…'}</p>
    <div className="setup-actions"><button className="btn ghost" onClick={() => connection.leaveGame()}>Back</button></div></div></div>;
}

/** Players gathering for a game: the code to share, who's here, and (for the host) Start. */
function GameLobbyView() {
  const on = useOnline();
  const lb = on.lobby!;
  return (
    <div className="page setup single">
      <div className="setup-card panel game-lobby">
        <h1>{lb.quick ? 'Quick game' : 'Your game'}</h1>
        {!lb.quick && <p>Share this code: <b className="room-code">{lb.code}</b></p>}
        <p className="muted">{lb.members.length} of {lb.seats} seats taken. {lb.quick ? 'It starts when full, or 30 seconds after a second player arrives.' : 'Bots fill the empty seats when the game starts.'}</p>
        <div className="lobby-members">
          {lb.members.map((m, k) => <LobbyMember key={k} name={m.name} look={m.look} host={m.host} />)}
          {Array.from({ length: Math.max(0, lb.seats - lb.members.length) }, (_, k) => <div key={`e${k}`} className="lobby-member empty"><span>{lb.quick ? 'waiting…' : 'bot'}</span></div>)}
        </div>
        {on.error && <p className="bad">{on.error}</p>}
        <div className="setup-actions">
          {lb.youHost && <button className="btn primary" onClick={() => connection.startGame()}>Start the game</button>}
          {!lb.youHost && <span className="muted">Waiting for the host to start…</span>}
          <button className="btn ghost" onClick={() => connection.leaveGame()}>Leave</button>
        </div>
      </div>
    </div>
  );
}
function LobbyMember({ name, look, host }: { name: string; look: Look; host: boolean }) {
  const img = useCharacter(look);
  return <div className="lobby-member">{img && <img src={img} alt="" />}<span>{name}{host ? ' ★' : ''}</span></div>;
}

/** The online part of the New Game page: host a game, join one with a code, or jump into a quick game. */
export function OnlineGameMenu() {
  const on = useOnline();
  const [seats, setSeats] = useState(6);
  const [code, setCode] = useState('');
  useEffect(() => { if (on.status === 'offline') connect(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = on.status === 'online';
  return (
    <div className="setup-card panel online-games">
      <h2>Play online</h2>
      <p className="muted small">Up to 8 Soul Mages in one game; bots fill the empty seats. Every move has a 1-minute clock: let it run out three times and a bot takes your seat.</p>
      {!ok && <p className="muted small">{on.status === 'connecting' ? 'Connecting…' : <>Not connected. <button className="btn small" onClick={connect}>Connect</button></>}</p>}
      {on.error && <p className="bad small">{on.error}</p>}
      <label className="field">Seats
        <div className="seg">{[2, 3, 4, 5, 6, 7, 8].map((k) => <button key={k} className={k === seats ? 'on' : ''} onClick={() => setSeats(k)}>{k}</button>)}</div>
      </label>
      <div className="setup-actions">
        <button className="btn primary" disabled={!ok} onClick={() => connection.hostGame(seats)}>Host a game</button>
        <button className="btn" disabled={!ok} onClick={() => connection.quickGame()}>Quick game</button>
      </div>
      <div className="field join-row">Join a friend's game
        <div className="join-inputs">
          <input value={code} maxLength={5} placeholder="CODE" onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === 'Enter' && ok && code.length === 5) connection.joinGame(code); }} />
          <button className="btn" disabled={!ok || code.length !== 5} onClick={() => connection.joinGame(code)}>Join</button>
        </div>
      </div>
    </div>
  );
}
