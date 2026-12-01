import { useEffect, useMemo, useState } from 'react';
import { CARDS, REGION_NAMES, getCard } from '../game/cards';
import { Game } from '../game/engine';
import type { CardDef, Region } from '../game/types';

export const KEYWORDS: Record<string, string> = {
  Horde: 'Horde hollows that share part of a name can stack by moving or summoning onto each other. The top card gets +1 Power per card in the stack. If the top card dies in battle the whole Horde dies; if killed by a spell, the next card continues.',
  Rush: 'May move 2 spaces forward instead of 1, passing through friendly hollows (not enemies).',
  Nimble: 'May move diagonally in any direction.',
  Stealth: 'May be summoned face-down. It flips face-up when it takes damage or enters a battle. Its other abilities are inactive until then.',
  Allure: "Opponents can't end a hollow's movement further from this hollow than where it started.",
  Nullify: "Can't be the target of spells.",
  Cannibalize: "When summoned, kill a hollow card in your hand (it becomes a Lingering Soul, or goes to Purgatory if it has no soul). If you can't, this hollow dies.",
  Canabalize: "When summoned, kill a hollow card in your hand (it becomes a Lingering Soul, or goes to Purgatory if it has no soul). If you can't, this hollow dies.",
  Canibalize: "When summoned, kill a hollow card in your hand (it becomes a Lingering Soul, or goes to Purgatory if it has no soul). If you can't, this hollow dies.",
  Summon: 'Triggers when the hollow is summoned (or flipped face-up after a Stealth summon).',
  Death: 'Triggers when the hollow is killed after being summoned.',
  Battle: 'Triggers when the hollow enters a battle as attacker or defender.',
  Command: 'Can be used instead of moving during your Move phase.',
  Ambush: 'Triggers when the hollow is flipped face-up after being Stealthed.',
  Bloodlust: 'Triggers whenever an enemy hollow is killed.',
  Drown: 'Put the card on the bottom of Purgatory face-down. Drowned hollows do not become souls.',
  Condemn: 'Send directly to Purgatory. Condemned hollows do not become souls.',
  Banish: 'Remove from the game (to the Banish zone).',
};

const TRIGGERS = ['Summon', 'Death', 'Battle', 'Command', 'Ambush', 'Bloodlust'];

export const REGIONS: Region[] = ['Basics', 'Bloodflats', 'DarkForest', 'Peaks', 'Vast'];

export function typeLabel(c: CardDef) {
  if (c.type === 'starter') return 'Starter';
  if (c.type === 'creature') return 'Hollow';
  return c.battle ? 'Battle Spell' : 'Spell';
}

export function CardImg({ card, className = '', onClick, title }: { card: CardDef; className?: string; onClick?: () => void; title?: string }) {
  return <img className={`card-img ${className}`} src={card.img} alt={card.name} title={title ?? card.name} loading="lazy" draggable={false} onClick={onClick} />;
}

/** The keywords (and trigger words) a card's rules text uses, for showing their explanations. */
export function keywordsIn(card: CardDef): string[] {
  // Trigger words (Summon:, Death:, ...) only count when used as a trigger, not in plain rules text.
  const kws = Object.keys(KEYWORDS).filter((k) => (TRIGGERS.includes(k)
    ? new RegExp(`\\b${k}\\s*:`).test(card.text)
    : new RegExp(`\\b${k}\\b`, 'i').test(card.text)));
  // The three spellings of Cannibalize explain the same thing: show it once.
  return kws.filter((k, i) => kws.findIndex((x) => KEYWORDS[x] === KEYWORDS[k]) === i);
}
export function CardDetails({ card }: { card: CardDef }) {
  const kws = keywordsIn(card);
  return (
    <div className="card-details">
      <h3>{card.name}</h3>
      <div className="detail-tags">
        <span className={`tag region-${card.region}`}>{REGION_NAMES[card.region]}</span>
        <span className="tag">{typeLabel(card)}</span>
        {card.type === 'creature' && <span className="tag power">Power {card.power}</span>}
        {card.type !== 'spell' && <span className="tag soul">Soul {card.souls}</span>}
        {card.type === 'spell' && <span className="tag soul">Cost {card.cost}</span>}
      </div>
      <p className="card-text">{card.text}</p>
      {card.note && <p className="card-note">⚠ {card.note}</p>}
      {kws.length > 0 && (
        <dl className="kw-list">
          {kws.map((k) => (<div key={k}><dt>{k}</dt><dd>{KEYWORDS[k]}</dd></div>))}
        </dl>
      )}
    </div>
  );
}

export function CardZoom({ card, onClose, children }: { card: CardDef; onClose: () => void; children?: React.ReactNode }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal zoom" onClick={(e) => e.stopPropagation()}>
        <CardImg card={card} className="zoom-img" />
        <div className="zoom-side">
          <CardDetails card={card} />
          {children}
          <button className="btn ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export interface Filters { q: string; regions: Region[]; types: string[]; sort: 'region' | 'name' | 'power' | 'cost' }
export const defaultFilters = (): Filters => ({ q: '', regions: [], types: [], sort: 'region' });

/** `owned`: when given, only cards with at least one copy owned are listed. */
export function useFilteredCards(f: Filters, includeStarters: boolean, owned?: Record<string, number>) {
  return useMemo(() => {
    const q = f.q.trim().toLowerCase();
    let list = CARDS.filter((c) => (includeStarters || c.type !== 'starter') && (!owned || (owned[c.id] ?? 0) > 0));
    if (q) list = list.filter((c) => c.name.toLowerCase().includes(q) || c.text.toLowerCase().includes(q));
    if (f.regions.length) list = list.filter((c) => f.regions.includes(c.region));
    if (f.types.length) list = list.filter((c) => f.types.includes(typeLabel(c)));
    const order = (c: CardDef) => (c.type === 'creature' ? 0 : c.type === 'spell' ? 1 : 2);
    const cmp: Record<Filters['sort'], (a: CardDef, b: CardDef) => number> = {
      region: (a, b) => REGIONS.indexOf(a.region) - REGIONS.indexOf(b.region) || order(a) - order(b) || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name),
      power: (a, b) => (b.power ?? -1) - (a.power ?? -1) || a.name.localeCompare(b.name),
      cost: (a, b) => (a.cost ?? a.souls ?? 0) - (b.cost ?? b.souls ?? 0) || a.name.localeCompare(b.name),
    };
    return [...list].sort(cmp[f.sort]);
  }, [f, includeStarters, owned]);
}

export function FilterBar({ f, setF, showStarterType }: { f: Filters; setF: (f: Filters) => void; showStarterType?: boolean }) {
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const types = ['Hollow', 'Spell', 'Battle Spell', ...(showStarterType ? ['Starter'] : [])];
  return (
    <div className="filterbar">
      <input className="search" placeholder="Search name or rules text…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <div className="chips">
        {REGIONS.map((r) => (
          <button key={r} className={`chip region-${r} ${f.regions.includes(r) ? 'on' : ''}`} onClick={() => setF({ ...f, regions: toggle(f.regions, r) })}>{REGION_NAMES[r].replace('The ', '')}</button>
        ))}
      </div>
      <div className="chips">
        {types.map((t) => (
          <button key={t} className={`chip ${f.types.includes(t) ? 'on' : ''}`} onClick={() => setF({ ...f, types: toggle(f.types, t) })}>{t}</button>
        ))}
      </div>
      <label className="sort">Sort
        <select value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as Filters['sort'] })}>
          <option value="region">Region</option><option value="name">Name</option><option value="power">Power</option><option value="cost">Cost / Soul</option>
        </select>
      </label>
    </div>
  );
}

export function useZoom() {
  const [zoom, setZoom] = useState<CardDef | null>(null);
  return { zoom, setZoom, close: () => setZoom(null) };
}

/** Region colours for composition bars. */
const REGION_COLOR: Record<Region, string> = { Basics: '#8a7ab0', Bloodflats: '#b8433a', DarkForest: '#3f8a52', Peaks: '#8fb8dc', Vast: '#2f8aa6' };
/** Is this deck attuned (8+ cards from one region)? Shows the perk or how close it is, over a bar of where its cards come from. */
export function AttunementLine({ cards }: { cards: string[] }) {
  const n: Partial<Record<Region, number>> = {};
  for (const id of cards) { const r = getCard(id).region; n[r] = (n[r] ?? 0) + 1; }
  const wild = (Object.entries(n) as [Region, number][]).filter(([r]) => r !== 'Basics').sort((a, b) => b[1] - a[1]);
  const [best, count] = wild[0] ?? [undefined, 0];
  const need = Game.ATTUNE_AT;
  const total = Math.max(cards.length, 20);
  const bar = (
    <div className="attune-bar" aria-hidden>
      {REGIONS.filter((r) => n[r]).map((r) => <i key={r} title={`${REGION_NAMES[r]}: ${n[r]}`} style={{ width: `${(n[r]! / total) * 100}%`, background: REGION_COLOR[r] }} />)}
      <b style={{ left: `${(need / total) * 100}%` }} title="8 cards from one region attune the deck" />
    </div>
  );
  if (best && count >= need) {
    return <div className="attune"><p className={`attune-line on region-${best}`}>✦ Attuned to {REGION_NAMES[best]}: {Game.ATTUNE_PERK[best as Exclude<Region, 'Basics'>]}</p>{bar}</div>;
  }
  return <div className="attune" title="A deck with 8+ cards from one region is attuned to it, and gains that region's perk"><p className="attune-line muted">Attunement: {best ? `${count}/${need} ${REGION_NAMES[best]} cards` : `${need} cards from one region`}</p>{bar}</div>;
}

/** The − count + control under a card in the deck builders: take a copy out or put one in, right from the card. */
export function CardStepper({ name, inDeck, owned, canAdd, onAdd, onRemove }: { name: string; inDeck: number; owned: number; canAdd: boolean; onAdd: () => void; onRemove: () => void }) {
  return (
    <div className="card-stepper">
      <button onClick={onRemove} disabled={inDeck <= 0} aria-label={`Remove a copy of ${name}`} title="Take one out of the deck">−</button>
      <span className={inDeck ? 'in' : ''} title={`${inDeck} in the deck · ${owned} owned`}>{inDeck}<small>/{owned}</small></span>
      <button onClick={onAdd} disabled={!canAdd} aria-label={`Add a copy of ${name}`} title="Put one in the deck">+</button>
    </div>
  );
}
