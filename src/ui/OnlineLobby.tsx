import { useEffect, useState } from 'react';
import { type DeckList, countCards, validateDeck } from '../game/decks';
import { useAccount } from '../net/account';
import { DEFAULT_LOOK, loadProfile } from '../campaign/profile';
import { recordDuel } from '../campaign/campaign';
import { connection, useOnline } from '../net/client';
import { characterUrl } from './character';
import { Match } from './Match';

/**
 * Online duels: find a match against the next player looking for one, or host a private room and share its code.
 * The server runs the match; this screen shows it through the normal battle screen.
 */
export function OnlineLobby({ decks, onMatchChange }: { decks: DeckList[]; onMatchChange: (b: boolean) => void }) {
  const on = useOnline();
  // Online, a deck must be a ready-made one or built from cards your account owns (the server checks this too).
  const me = useAccount();
  const owned = me?.collection ?? {};
  const playable = (d: DeckList) => d.preset || (!!me && Object.entries(countCards(d.cards)).every(([id, n]) => (owned[id] ?? 0) >= n));
  const legal = decks.filter((d) => validateDeck(d.cards).length === 0 && playable(d));
  const [mine, setMine] = useState(legal[0]?.id ?? '');
  const [code, setCode] = useState('');
  const profile = loadProfile();
  const deck = legal.find((d) => d.id === mine)?.cards;

  useEffect(() => { if (on.status === 'offline' && !on.game) connection.connect(profile?.name ?? 'Nameless', profile?.look ?? DEFAULT_LOOK); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const inMatch = !!on.game;
  useEffect(() => { onMatchChange(inMatch); }, [inMatch]); // eslint-disable-line react-hooks/exhaustive-deps
  // Count each finished online duel once in your record.
  useEffect(() => {
    if (!on.ended || on.ended.winner === null) return;
    recordDuel(on.ended.winner === 0 ? 'won' : on.ended.winner === 1 ? 'lost' : 'drawn');
  }, [on.ended]);

  if (on.game) {
    return (
      <Match key={on.game.s.players[1].name + on.game.s.first} game={on.game}
        title={`Online duel: ${on.game.s.players[0].name} vs ${on.game.s.players[1].name}`}
        duelists={{ left: on.you ? characterUrl(on.you.look) : undefined, right: on.opp ? characterUrl(on.opp.look) : undefined }}
        onExit={() => connection.leaveMatch()} />
    );
  }

  const waiting = on.queued || !!on.room;
  return (
    <div className="setup-card panel online-lobby">
      <h1>Online Duel</h1>
      <p className="muted">Duel another Soul Mage. Find a match with whoever is looking, or host a private room and give a friend its code.</p>
      <div className={`online-status ${on.status}`}>
        {on.status === 'online' ? `● Connected as ${profile?.name ?? 'Nameless'}` : on.status === 'connecting' ? '○ Connecting to the server…' : '○ Not connected'}
        {on.status === 'offline' && <button className="btn small" onClick={() => connection.connect(profile?.name ?? 'Nameless', profile?.look ?? DEFAULT_LOOK)}>Connect</button>}
      </div>
      {on.error && <p className="bad">{on.error}</p>}
      {!legal.length && <p className="bad">You have no legal decks yet: build one first.</p>}
      {!me && <p className="muted small">Without signing in, only the ready-made decks can be played online. Sign in from the main menu to play your own.</p>}
      <label className="field">Your deck
        <select value={mine} disabled={waiting} onChange={(e) => setMine(e.target.value)}>
          {legal.map((d) => <option key={d.id} value={d.id}>{d.name}{d.preset ? ' (starter)' : ''}</option>)}
        </select>
      </label>
      {on.queued && <div className="online-wait">Searching for an opponent…<button className="btn small ghost" onClick={() => connection.cancel()}>Cancel</button></div>}
      {on.room && (
        <div className="online-wait">
          Your room code: <b className="room-code">{on.room}</b>
          <span className="muted small">Give it to a friend. The duel starts when they join.</span>
          <button className="btn small ghost" onClick={() => connection.cancel()}>Close the room</button>
        </div>
      )}
      {!waiting && (
        <>
          <div className="setup-actions">
            <button className="btn primary" disabled={on.status !== 'online' || !deck} onClick={() => deck && connection.findMatch(deck)}>Find a match</button>
            <button className="btn" disabled={on.status !== 'online' || !deck} onClick={() => deck && connection.hostRoom(deck)}>Host a room</button>
          </div>
          <div className="field join-row">Join a friend's room
            <div className="join-inputs">
              <input value={code} maxLength={5} placeholder="CODE" onChange={(e) => setCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => { if (e.key === 'Enter' && deck && code.length === 5) connection.joinRoom(code, deck); }} />
              <button className="btn" disabled={on.status !== 'online' || !deck || code.length !== 5} onClick={() => deck && connection.joinRoom(code, deck)}>Join</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
