// Opening a prize pack: it gathers power, tears open in a burst of its set's particles, and the cards rise and flip.
// Rares hold back a moment, pulse gold, then flip in a blaze of light.
import { useEffect, useMemo, useState } from 'react';
import { type OpenedPack, type PackSet, PACK_SET_NAMES } from '../campaign/campaign';
import { REGION_INFO } from '../campaign/regions';
import { dissolveValue } from '../market/market';
import { getCard } from '../game/cards';
import { CardImg } from './cardui';
import './pack.css';
import { sfx } from './sound';

type Shape = 'mote' | 'drop' | 'leaf' | 'flake' | 'bubble' | 'spark';
/** Each set's particles: its colours and the shape they take. */
const PARTICLES: Record<PackSet, { colors: string[]; shape: Shape; light: string }> = {
  Basics: { colors: ['#f4e8ff', '#d9bcff', '#a77de0'], shape: 'mote', light: '#c9a6ff' },
  Bloodflats: { colors: ['#ff5a45', '#c8141f', '#ffb35a', '#7a0b12'], shape: 'drop', light: '#ff6a4a' },
  DarkForest: { colors: ['#8fdc6e', '#3f8f3a', '#c7a6ff', '#e6ff9a'], shape: 'leaf', light: '#9be07a' },
  Peaks: { colors: ['#ffffff', '#dff1ff', '#9cc8ef'], shape: 'flake', light: '#d8f0ff' },
  Vast: { colors: ['#9ff0ff', '#3fb8d9', '#e8fbff', '#1f7f9e'], shape: 'bubble', light: '#7fe3ff' },
};

type Mode = 'gather' | 'burst' | 'rare';
/** A cloud of particles: drawn in from all around (gather), sprayed from the torn top (burst), or sparkling up (rare). */
function Particles({ set, mode, count, delay = 0 }: { set: PackSet; mode: Mode; count: number; delay?: number }) {
  const theme = PARTICLES[set];
  const shape: Shape = mode === 'rare' ? 'spark' : theme.shape;
  const colors = mode === 'rare' ? ['#fff7d0', '#f2c94c', '#ffe58a', '#ffffff'] : theme.colors;
  const bits = useMemo(() => Array.from({ length: count }, (_, i) => {
    const a = mode === 'burst' ? -Math.PI / 2 + (Math.random() - 0.5) * 2.4 : Math.random() * Math.PI * 2;
    const dist = mode === 'gather' ? 160 + Math.random() * 140 : mode === 'burst' ? 120 + Math.random() * 220 : 40 + Math.random() * 120;
    return {
      x: Math.cos(a) * dist, y: Math.sin(a) * dist * (mode === 'rare' ? 0.6 : 1) - (mode === 'rare' ? 60 : 0),
      d: delay + (mode === 'gather' ? Math.random() * 0.9 : mode === 'burst' ? Math.random() * 0.25 : Math.random() * 1.6),
      s: 3 + Math.floor(Math.random() * (shape === 'flake' || shape === 'bubble' ? 6 : 5)),
      r: Math.floor(Math.random() * 360), c: colors[i % colors.length], dur: 0.7 + Math.random() * 0.8,
    };
  }), [count, mode, delay, shape, colors]);
  return (
    <div className={`pk-particles pk-${mode}`} aria-hidden>
      {bits.map((b, i) => (
        <span key={i} className={`pk-bit pk-${shape}`}
          style={{ '--x': `${b.x}px`, '--y': `${b.y}px`, '--d': `${b.d}s`, '--s': `${b.s}px`, '--r': `${b.r}deg`, '--c': b.c, '--dur': `${b.dur}s` } as React.CSSProperties} />
      ))}
    </div>
  );
}

/** A pack's art; packs without art yet show a framed placeholder in the set's colour. */
export function PackImg({ set, className = '' }: { set: PackSet; className?: string }) {
  const [ok, setOk] = useState(true);
  return ok ? <img className={`pack-img ${className}`} src={`packs/${set}.png`} alt="" draggable={false} onError={() => setOk(false)} />
    : <div className={`pack-img pack-fallback ${className}`} style={{ ['--tint' as string]: set === 'Basics' ? '#5a4a78' : REGION_INFO[set].tint }}><span>{PACK_SET_NAMES[set]}</span></div>;
}

export type PackStage = 'charge' | 'tear' | 'reveal';
const CHARGE_MS = 1150, TEAR_MS = 950;

/** The opening of one pack. `onRevealed` fires once the cards are out (the shelf unlocks again). */
export function PackOpening({ pack, packImg, onRevealed }: { pack: OpenedPack; packImg: (cls: string) => React.ReactNode; onRevealed?: () => void }) {
  const [stage, setStage] = useState<PackStage>('charge');
  useEffect(() => {
    sfx('packCharge');
    const timers = [
      window.setTimeout(() => { setStage('tear'); sfx('packTear'); }, CHARGE_MS),
      window.setTimeout(() => { setStage('reveal'); onRevealed?.(); }, CHARGE_MS + TEAR_MS),
    ];
    // Each card's flip, with a fanfare for a rare and a chime for a card new to the collection.
    let at = 0.55;
    pack.cards.forEach((_, k) => {
      const rare = pack.rares.includes(k);
      at += rare ? 1.25 : 0.5;
      const when = CHARGE_MS + TEAR_MS + (at - (rare ? 0 : 0.05)) * 1000;
      timers.push(window.setTimeout(() => { sfx('cardFlip'); if (rare) sfx('rare'); else if (pack.fresh?.includes(k)) window.setTimeout(() => sfx('newCard'), 220); }, when + 250));
    });
    return () => timers.forEach(clearTimeout);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const light = PARTICLES[pack.set].light;
  // Cards flip one after another; a rare waits a little longer, pulsing, before it turns.
  let at = 0.55;
  const flipAt = pack.cards.map((_, k) => { const rare = pack.rares.includes(k); at += rare ? 1.25 : 0.5; return at - (rare ? 0 : 0.05); });
  return (
    <div className={`pk-stage pk-${stage}`} style={{ '--light': light } as React.CSSProperties}>
      {stage !== 'reveal' && (
        <div className="pk-pack-wrap">
          <div className="pk-aura" />
          {stage === 'charge' && <Particles set={pack.set} mode="gather" count={34} />}
          <div className="pk-pack">
            {packImg('pk-body')}
            {packImg('pk-strip')}
          </div>
          {stage === 'tear' && (<>
            <div className="pk-beam" />
            <div className="pk-flash" />
            <Particles set={pack.set} mode="burst" count={56} />
          </>)}
        </div>
      )}
      {stage === 'reveal' && (
        <div className="pk-cards">
          {pack.cards.map((id, k) => {
            const rare = pack.rares.includes(k);
            return (
              <div key={k} className={`pk-card${rare ? ' rare' : ''}`} style={{ '--k': k, '--flip': `${flipAt[k]}s` } as React.CSSProperties}>
                {rare && <div className="pk-rays" />}
                {rare && <div className="pk-halo" />}
                <div className="pk-flipper">
                  <img className="pk-back" src="cards/CardBack.png?v=2" alt="" />
                  <CardImg card={getCard(id)} className="pk-front" />
                </div>
                {rare && <Particles set={pack.set} mode="rare" count={26} delay={flipAt[k]} />}
                {rare && <span className="pk-rare-tag">Rare!</span>}
                {!rare && pack.fresh?.includes(k) && <span className="pk-new-tag">New!</span>}
                {pack.dissolved?.includes(k) && <span className="pk-ps-tag" title="You already own every copy you can use: this one dissolved into Pure Soul">+{dissolveValue(id)} Pure Soul</span>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
