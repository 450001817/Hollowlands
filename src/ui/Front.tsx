// The front of the game: landing page, lore, character creator and main menu.
import { useEffect, useRef, useState } from 'react';
import {
  FACES, HAIRS, HAIR_CHOICES, HAIR_COLORS, hairShown, ROBES, SKINS, randomLook,
  type Look, type Profile, type Sex,
} from '../campaign/profile';
import { useCharacter } from './character';
import { CHAMPION_POINTS, loadCampaign, loadCareer, loadCollection } from '../campaign/campaign';
import { signedIn } from '../storage';
import { AccountPanel } from './AccountPanel';
import { CARDS } from '../game/cards';
import { SoulFireSprite } from './SoulFire';
import { SoulBraziers } from './SoulBraziers';
import { sfx } from './sound';
import { Orb } from './Orb';
import { merchantOf } from '../market/market';
import { pureSoul, useMarket } from '../market/client';
import { PureSoul } from './Market';
import './front.css';

// ───────────── Landing ─────────────
/** The Acropolis at night, the orb of souls above it, and the title. Any key or click goes on. */
export function Landing({ onStart }: { onStart: () => void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 2400);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const go = (e: Event) => { if (e instanceof KeyboardEvent && ['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) return; onStart(); };
    window.addEventListener('keydown', go);
    window.addEventListener('pointerdown', go);
    return () => { window.removeEventListener('keydown', go); window.removeEventListener('pointerdown', go); };
  }, [ready, onStart]);
  return (
    <div className="front landing">
      {/* The art and its brazier flames share one box with the art's shape, so the flames stay on their braziers. */}
      <div className="landing-scene">
        <img className="landing-art" src="front/landing.png" alt="" />
        <SoulBraziers src="front/landing.png" />
      </div>
      <div className="front-vignette" />
      <Orb res={112} className="landing-orb" />
      <div className="title-card">
        <h1 className="title-word">Hollowlands</h1>
      </div>
      <p className={`press-start${ready ? ' on' : ''}`}>Press any button to begin</p>
    </div>
  );
}

// ───────────── Lore ─────────────
const LORE = [
  'Before the hollowing, the island had a name. Now it is the Hollowlands: four broken lands, the Bloodflats, the Dark Forest, the Frozen Peaks and the drowned Vast, circling the white stone of the Acropolis.',
  'Something drained the island of its souls. What it left behind are the Husks: beasts, sirens, goblins and worse, hungry husks that remember only how to fight. Their lingering souls drift through the wilds, waiting to be bound.',
  'Every age, the last Soul Mages climb the Acropolis to contend for the power at its heart. The body stays on the plateau to duel. The soul goes out into the wilds, to bind Husks and unearth forgotten spells.',
  'Win enough duels and you are Champion, and the Acropolis answers to you, for a while. You were human once. Show the island what remains.',
];
/** A short telling of the world, shown once before the first character is made. */
export function Lore({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const next = () => (i + 1 < LORE.length ? setI(i + 1) : onDone());
  return (
    <div className="front lore" onClick={next}>
      <img className="front-bg dim" src="front/overlook.png" alt="" />
      <div className="front-vignette" />
      <div className="lore-card">
        <p key={i} className="lore-text">{LORE[i]}</p>
        <div className="lore-foot">
          <span className="lore-dots">{LORE.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</span>
          <button className="btn ghost small" onClick={(e) => { e.stopPropagation(); onDone(); }}>Skip</button>
          <button className="btn primary" onClick={(e) => { e.stopPropagation(); next(); }}>{i + 1 < LORE.length ? 'Continue' : 'Make your Soul Mage'}</button>
        </div>
      </div>
    </div>
  );
}

// ───────────── Character creator ─────────────
function Cycle({ label, value, count, names, onChange }: { label: string; value: number; count: number; names?: string[]; onChange: (v: number) => void }) {
  return (
    <div className="cc-row">
      <span className="cc-label">{label}</span>
      <div className="cc-cycle">
        <button className="btn small ghost" onClick={() => onChange((value + count - 1) % count)} aria-label={`Previous ${label}`}>&lt;</button>
        <span className="cc-value">{names ? names[value] : `${value + 1}`}</span>
        <button className="btn small ghost" onClick={() => onChange((value + 1) % count)} aria-label={`Next ${label}`}>&gt;</button>
      </div>
    </div>
  );
}
function Swatches({ label, ramps, value, onChange }: { label: string; ramps: { name: string; ramp: string[] }[]; value: number; onChange: (v: number) => void }) {
  return (
    <div className="cc-row">
      <span className="cc-label">{label}</span>
      <div className="cc-swatches">
        {ramps.map((r, i) => (
          <button key={r.name} className={`swatch${i === value ? ' on' : ''}`} title={r.name} aria-label={r.name} onClick={() => onChange(i)}
            style={{ background: `linear-gradient(135deg, ${r.ramp[3]} 0 50%, ${r.ramp[1]} 50% 100%)` }} />
        ))}
        <span className="cc-swatch-name muted small">{ramps[value]?.name}</span>
      </div>
    </div>
  );
}

/** Make (or remake) your Soul Mage. All options are withered folk: the island has taken its toll. */
export function CharacterCreator({ initial, title = 'Shape your Soul Mage', confirm = 'Rise', onDone, onCancel }: {
  initial?: Profile | null; title?: string; confirm?: string; onDone: (p: Profile) => void; onCancel?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [look, setLook] = useState<Look>(initial?.look ?? randomLook(Math.random));
  const [soul, setSoul] = useState(false);
  const sprite = useCharacter(look, soul);
  const set = (k: keyof Look) => (v: number) => setLook({ ...look, [k]: v });
  const setSex = (sex: Sex) => setLook({ ...look, sex, hair: hairShown(look.hair), face: Math.min(look.face, FACES[sex].length - 1) });
  const finalName = name.trim() || 'Nameless';
  return (
    <div className="front creator">
      <img className="front-bg dim" src="front/overlook.png" alt="" />
      <div className="front-vignette" />
      <div className="cc-stage">
        <div className={`cc-figure${soul ? ' soul' : ''}`}>{sprite ? <img src={sprite} alt="Your Soul Mage" /> : <div className="cc-loading muted">…</div>}</div>
        <div className="cc-view seg">
          <button className={soul ? '' : 'on'} onClick={() => setSoul(false)}>Body</button>
          <button className={soul ? 'on' : ''} onClick={() => setSoul(true)}>Soul</button>
        </div>
      </div>
      <div className="cc-panel panel">
        <h1>{title}</h1>
        <label className="cc-row"><span className="cc-label">Name</span>
          <input className="cc-name" value={name} maxLength={18} placeholder="Nameless" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="cc-row"><span className="cc-label">Body</span>
          <div className="seg">
            <button className={look.sex === 'm' ? 'on' : ''} onClick={() => setSex('m')}>Male</button>
            <button className={look.sex === 'f' ? 'on' : ''} onClick={() => setSex('f')}>Female</button>
          </div>
        </div>
        <Swatches label="Skin" ramps={SKINS} value={look.skin} onChange={set('skin')} />
        <Cycle label="Face" value={look.face} count={FACES[look.sex].length} names={FACES[look.sex]} onChange={set('face')} />
        <Cycle label="Hair" value={Math.max(0, HAIR_CHOICES.indexOf(hairShown(look.hair)))} count={HAIR_CHOICES.length}
          names={HAIR_CHOICES.map((h) => HAIRS[look.sex][h])} onChange={(v) => setLook({ ...look, hair: HAIR_CHOICES[v] })} />
        <Swatches label="Hair colour" ramps={HAIR_COLORS} value={look.hairColor} onChange={set('hairColor')} />
        <Cycle label="Robe" value={look.robe} count={ROBES.length} names={ROBES} onChange={set('robe')} />
        {!initial && <AccountPanel intro="Already have a Soul Mage? Sign in to bring it, and your decks, to this device." />}
        <div className="cc-actions">
          <button className="btn ghost" onClick={() => setLook(randomLook(Math.random))}>Randomise</button>
          {onCancel && <button className="btn ghost" onClick={onCancel}>Cancel</button>}
          <button className="btn primary" onClick={() => onDone({ name: finalName, look, loreSeen: true })}>{confirm}, {finalName}</button>
        </div>
      </div>
    </div>
  );
}

// ───────────── Main menu ─────────────
/** Your Soul Mage at the edge of the Acropolis, overlooking the island, ready to fight for it. */
export function MainMenu({ profile, hasSave, onContinue, onNewGame, onCollection, onDuel, onMarket, onEditCharacter, onDevTools }: {
  profile: Profile; hasSave: boolean; onContinue: () => void; onNewGame: () => void; onCollection: () => void; onDuel: () => void; onMarket: () => void; onEditCharacter: () => void;
  /** Admins only. */
  onDevTools?: () => void;
}) {
  const sprite = useCharacter(profile.look);
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3500); return () => clearTimeout(t); }, [armed]);
  // Starting a game: a ghostly flame kindles between the mage's hands, then the game opens.
  const [kindled, setKindled] = useState(false);
  // Pointing at (or tabbing to) a way into a game already sets the hands and eyes alight; leaving puts it out.
  const [eager, setEager] = useState(false);
  const warm = { onMouseEnter: () => { setEager(true); sfx('hover'); }, onMouseLeave: () => setEager(false), onFocus: () => setEager(true), onBlur: () => setEager(false) };
  const kindle = (go: () => void) => { if (kindled) return; setKindled(true); sfx('kindle'); window.setTimeout(go, 1600); };
  return (
    <div className={`front menu${kindled ? ' kindled' : ''}`}>
      <img className="front-bg" src="front/overlook.png" alt="" />
      <div className="front-vignette soft" />
      <div className="kindle-glow" />
      <div className="menu-row">
      <button className="menu-hero" onClick={onEditCharacter} title="Change your Soul Mage's look">
        {sprite && <SoulFireSprite src={sprite} sex={profile.look.sex} lit={kindled || eager} alt={profile.name} className="hero-sprite" />}
      </button>
      <nav className="menu-panel" aria-label="Main menu">
        <p className="menu-title">Hollowlands</p>
        <p className="menu-name">{profile.name}</p>
        <MenuProgress />
        {hasSave && <button className="menu-item" {...warm} onClick={() => kindle(onContinue)}>Continue<SaveSummary /></button>}
        <button className={`menu-item${armed ? ' danger' : ''}`} {...warm} onClick={() => (hasSave && !armed ? setArmed(true) : kindle(onNewGame))}>
          {armed ? 'Abandon your game? Click again' : 'New game'}
        </button>
        <button className="menu-item" onMouseEnter={() => sfx('hover')} onClick={onCollection}>Decks &amp; collection</button>
        <button className="menu-item" onMouseEnter={() => sfx('hover')} onClick={onDuel}>Duel matchmaking</button>
        {onDevTools && <button className="menu-item" onMouseEnter={() => sfx('hover')} onClick={onDevTools}>Dev tools</button>}
        <AccountPanel />
      </nav>
      </div>
      <MarketMarker onOpen={onMarket} />
    </div>
  );
}

/** Where each region lies on the overlook art (front/overlook.png, 688×384), in its own pixels. */
const OVERLOOK = { w: 688, h: 384 };
const REGION_SPOT: Record<string, [number, number]> = { Bloodflats: [420, 158], DarkForest: [585, 178], Peaks: [590, 262], Vast: [438, 268] };
/** Today's market: a stall icon hovering over the merchant's region on the island below. Click to visit. */
function MarketMarker({ onOpen }: { onOpen: () => void }) {
  const m = merchantOf(useMarket());
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; s: number } | null>(null);
  useEffect(() => {
    // The art fills the screen like object-fit: cover, so place the marker the same way.
    const place = () => {
      const box = ref.current?.parentElement;
      if (!box) return;
      const W = box.clientWidth, H = box.clientHeight, s = Math.max(W / OVERLOOK.w, H / OVERLOOK.h);
      const [x, y] = REGION_SPOT[m.region];
      setPos({ x: (W - OVERLOOK.w * s) / 2 + x * s, y: (H - OVERLOOK.h * s) / 2 + y * s, s });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [m.region]);
  return (
    <button ref={ref} className="market-marker" onClick={onOpen} onMouseEnter={() => sfx('hover')}
      style={pos ? { left: pos.x, top: pos.y, ['--s' as string]: pos.s } : { visibility: 'hidden' }}
      title={`Today's market: ${m.name}, ${m.title}`} aria-label={`Open the daily market (${m.name}, ${m.title})`}>
      <span className="mm-float">
        <img src="merchants/market-icon.png" alt="" draggable={false} />
        <span className="mm-label"><b>Market</b>{m.name}</span>
      </span>
      <span className="mm-shadow" aria-hidden />
    </button>
  );
}

/** Your progress at a glance: how much of the card pool you own, games finished and crowns won. */
function MenuProgress() {
  const owned = loadCollection();
  const kinds = Object.values(owned).filter((n) => n > 0).length;
  const total = CARDS.filter((c) => c.type !== 'starter').length;
  const career = loadCareer();
  return (
    <div className="menu-progress">
      <div className="mp-bar" title={`${kinds} of ${total} different cards collected`}><i style={{ width: `${(kinds / total) * 100}%` }} /></div>
      <span>Collection {kinds}/{total} · <PureSoul n={pureSoul()} /></span>
      {career.games > 0 && <span>{career.crowns > 0 ? `♛ ${career.crowns} crown${career.crowns > 1 ? 's' : ''} · ` : ''}{career.games} game{career.games > 1 ? 's' : ''}</span>}
      {career.duels.won + career.duels.lost + career.duels.drawn > 0 && <span>Duels {career.duels.won}–{career.duels.lost}{career.duels.drawn ? `–${career.duels.drawn}` : ''}</span>}
    </div>
  );
}

/** Where the saved game stands, in one short line under Continue. */
function SaveSummary() {
  const c = signedIn() ? null : loadCampaign();
  if (!c) return null;
  const s = c.s;
  const what: Record<string, string> = { draft: 'drafting', build: 'building your deck', region: 'choosing a region', explore: 'exploring', others: 'returning', duels: 'duels', finals: 'the standoff', reward: 'opening prizes', over: 'over' };
  return <small className="save-summary">{s.round > 0 ? `Round ${s.round} · ` : ''}{what[s.phase] ?? s.phase} · {c.human.champ}/{CHAMPION_POINTS} champion points</small>;
}
