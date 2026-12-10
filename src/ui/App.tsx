import { useEffect, useRef, useState } from 'react';
import { type DeckList, PRESET_DECKS, loadDecks, saveDecks } from '../game/decks';
import { loadCampaign, saveCampaign } from '../campaign/campaign';
import { type Profile, loadProfile, saveProfile } from '../campaign/profile';
import { CardPool } from './CardPool';
import { DeckBuilder } from './DeckBuilder';
import { CampaignScreen } from './CampaignScreen';
import { PlayScreen } from './PlayScreen';
import { CharacterCreator, Landing, Lore, MainMenu } from './Front';
import { loadKit } from './character';
import { warmCardArt } from './preload';
import { SoundToggle } from './SoundToggle';
import { sfx } from './sound';
import { useMusic } from './music';
import { useAccount } from '../net/account';
import { DevTools } from './DevTools';
import { Market } from './Market';
import { connection } from '../net/client';

/** Where the player is: the front (landing → lore/creator → main menu) or one of the game screens. */
type Screen = 'front' | 'game' | 'collection' | 'duel' | 'market' | 'dev';
type FrontStage = 'landing' | 'lore' | 'create' | 'menu' | 'edit';

export function App() {
  const [screen, setScreen] = useState<Screen>('front');
  const [stage, setStage] = useState<FrontStage>('landing');
  const [leaving, setLeaving] = useState(false);
  /** The next screen flashes in out of the orb's light only straight after the landing; later returns just fade in. */
  const [fromOrb, setFromOrb] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(() => loadProfile());
  const me = useAccount();
  const [collectionTab, setCollectionTab] = useState<'decks' | 'pool'>('decks');
  const [userDecks, setUserDecks] = useState<DeckList[]>(() => loadDecks());
  const [inMatch, setInMatch] = useState(false);
  const [gameKey, setGameKey] = useState(0);
  useEffect(() => saveDecks(userDecks), [userDecks]);
  // A fresh copy of the account arrived (changes made on another device): show its decks and Soul Mage.
  const firstAccount = useRef(me);
  useEffect(() => {
    if (me === firstAccount.current) return;
    firstAccount.current = me;
    setUserDecks(loadDecks());
    const p = loadProfile();
    if (p) setProfile(p);
  }, [me]);
  useEffect(() => { void loadKit(); }, []);
  // Card art downloads quietly in the background, so cards show at once wherever they appear.
  useEffect(() => { warmCardArt(); }, []);
  // The landing and main menu are tense and mystical; everywhere else in the Acropolis is calmer (runs and battles ask for their own).
  useMusic(screen === 'front' ? 'menu' : 'acropolis');
  // Every button clicks (special moments add their own sounds on top).
  useEffect(() => {
    const click = (e: MouseEvent) => { const b = (e.target as Element | null)?.closest('button'); if (b && !(b as HTMLButtonElement).disabled) sfx('click'); };
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, []);
  const allDecks = [...userDecks, ...PRESET_DECKS];

  /** Leave the landing: the camera rushes into the orb of souls, and the next screen flashes in out of its light. */
  const start = () => {
    if (leaving) return;
    setLeaving(true);
    sfx('orbZoom');
    setTimeout(() => { setLeaving(false); setFromOrb(true); setStage(profile ? 'menu' : 'lore'); }, 950);
  };
  const keepProfile = (p: Profile) => { saveProfile(p); setProfile(p); setStage('menu'); };
  const toMenu = () => { setFromOrb(false); setScreen('front'); setStage('menu'); };

  if (screen === 'front') {
    return (
      <div className="front-root">
        <SoundToggle />
        {stage === 'landing' && <div className={`front-layer${leaving ? ' zoom-orb' : ''}`}><Landing onStart={start} /></div>}
        {stage === 'lore' && <div className={`front-layer ${fromOrb ? 'orb-flash-in' : 'fade-in'}`}><Lore onDone={() => setStage('create')} /></div>}
        {stage === 'create' && <div className="front-layer fade-in"><CharacterCreator onDone={keepProfile} /></div>}
        {stage === 'edit' && profile && (
          <div className="front-layer fade-in">
            <CharacterCreator initial={profile} title="Reshape your Soul Mage" confirm="Return" onDone={keepProfile} onCancel={() => setStage('menu')} />
          </div>
        )}
        {stage === 'menu' && profile && (
          <div className={`front-layer ${fromOrb ? 'orb-flash-in' : 'fade-in'}`}>
            <MainMenu
              profile={profile}
              hasSave={connection.hasGame() || (me ? me.hasSolo : !!loadCampaign())}
              onContinue={() => setScreen('game')}
              onNewGame={() => { if (me) { if (me.hasSolo) connection.abandonSolo(); } else saveCampaign(null); setGameKey((k) => k + 1); setScreen('game'); }}
              onCollection={() => setScreen('collection')}
              onDuel={() => setScreen('duel')}
              onMarket={() => setScreen('market')}
              onEditCharacter={() => setStage('edit')}
              onDevTools={me?.admin ? () => setScreen('dev') : undefined}
            />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="app">
      <SoundToggle />
      {!inMatch && (
        <header className="topbar">
          <button className="brand brand-button" onClick={toMenu} title="Back to the main menu">
            <span className="brand-mark">◈</span> Hollowlands
          </button>
          <nav>
            <button onClick={toMenu}>&lt; Main menu</button>
            {screen === 'collection' && (
              <>
                <button className={collectionTab === 'decks' ? 'active' : ''} onClick={() => setCollectionTab('decks')}>Decks</button>
                <button className={collectionTab === 'pool' ? 'active' : ''} onClick={() => setCollectionTab('pool')}>Collection</button>
              </>
            )}
          </nav>
        </header>
      )}
      <main className={inMatch ? 'main match-main' : 'main'}>
        {screen === 'game' && <CampaignScreen key={gameKey} onMatchChange={setInMatch} />}
        {screen === 'collection' && collectionTab === 'pool' && <CardPool />}
        {screen === 'collection' && collectionTab === 'decks' && <DeckBuilder userDecks={userDecks} setUserDecks={setUserDecks} />}
        {screen === 'dev' && <DevTools />}
        {screen === 'market' && <Market />}
        {screen === 'duel' && <PlayScreen decks={allDecks} onMatchChange={setInMatch} onEditDecks={() => { setCollectionTab('decks'); setScreen('collection'); }} />}
      </main>
    </div>
  );
}
