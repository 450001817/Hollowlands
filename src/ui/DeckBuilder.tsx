import { useMemo, useState } from 'react';
import { getCard } from '../game/cards';
import { DECK_SIZE, type DeckList, MAX_COPIES, PRESET_DECKS, copyLimit, countCards, newDeckId, validateDeck } from '../game/decks';
import { loadCollection } from '../campaign/campaign';
import { buildDeck } from '../game/deckcraft';
import { DeckRegions, CardImg, CardStepper, CardZoom, FilterBar, defaultFilters, typeLabel, useFilteredCards, useZoom } from './cardui';

export function DeckBuilder({ userDecks, setUserDecks }: { userDecks: DeckList[]; setUserDecks: (f: (d: DeckList[]) => DeckList[]) => void }) {
  const [selId, setSelId] = useState<string>(() => userDecks[0]?.id ?? PRESET_DECKS[0].id);
  const [f, setF] = useState(defaultFilters);
  // Only cards earned from prize packs can go into your decks, and no more copies than you own.
  const owned = useMemo(() => loadCollection(), []);
  const limit = (id: string) => Math.min(copyLimit(getCard(id)), owned[id] ?? 0);
  /** Everything you own, up to the copies a deck may hold: what Auto-build chooses from. */
  const ownedList = useMemo(() => Object.entries(owned).flatMap(([id, n]) => (getCard(id).type === 'starter' ? [] : Array(Math.min(copyLimit(getCard(id)), n)).fill(id))), [owned]);
  const autoBuild = () => update(buildDeck(ownedList, DECK_SIZE));
  const pool = useFilteredCards(f, false, owned);
  const { zoom, setZoom, close } = useZoom();
  const deck = userDecks.find((d) => d.id === selId) ?? PRESET_DECKS.find((d) => d.id === selId) ?? PRESET_DECKS[0];
  const editable = !deck.preset;
  const counts = useMemo(() => countCards(deck.cards), [deck.cards]);
  const errors = [...validateDeck(deck.cards), ...(editable ? Object.entries(counts).filter(([id, n]) => n > (owned[id] ?? 0)).map(([id]) => `You own only ${owned[id] ?? 0} of ${getCard(id).name}.`) : [])];

  const update = (cards: string[], name = deck.name) => setUserDecks((ds) => ds.map((d) => (d.id === deck.id ? { ...d, cards, name } : d)));
  const add = (id: string) => { if (editable && (counts[id] ?? 0) < limit(id) && deck.cards.length < DECK_SIZE) update([...deck.cards, id]); };
  const remove = (id: string) => { if (!editable) return; const k = deck.cards.lastIndexOf(id); if (k >= 0) update(deck.cards.filter((_, i) => i !== k)); };
  const create = (from?: DeckList) => {
    const d: DeckList = { id: newDeckId(), name: from ? `${from.name} (copy)` : 'New Deck', cards: from ? [...from.cards] : [] };
    setUserDecks((ds) => [d, ...ds]);
    setSelId(d.id);
  };
  const del = () => {
    if (!editable || !confirm(`Delete "${deck.name}"?`)) return;
    setUserDecks((ds) => ds.filter((d) => d.id !== deck.id));
    setSelId(userDecks.find((d) => d.id !== deck.id)?.id ?? PRESET_DECKS[0].id);
  };

  const entries = Object.entries(counts).map(([id, n]) => ({ c: getCard(id), n }))
    .sort((a, b) => (a.c.type === b.c.type ? (a.c.cost ?? a.c.power ?? 0) - (b.c.cost ?? b.c.power ?? 0) || a.c.name.localeCompare(b.c.name) : a.c.type === 'creature' ? -1 : 1));
  const creatures = deck.cards.filter((id) => getCard(id).type === 'creature').length;
  /** The list as plain text (name, then "3 Vampire Spawn" lines, husks before spells), copied to the clipboard. */
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const exportList = async () => {
    const line = (e: (typeof entries)[number]) => `${e.n} ${e.c.name}`;
    const text = [deck.name, '', `Husks (${creatures})`, ...entries.filter((e) => e.c.type !== 'spell').map(line), '',
      `Spells (${deck.cards.length - creatures})`, ...entries.filter((e) => e.c.type === 'spell').map(line)].join('\n');
    try { await navigator.clipboard.writeText(text); setCopied('ok'); } catch { setCopied('fail'); }
    setTimeout(() => setCopied(null), 1800);
  };

  return (
    <div className="page builder">
      <aside className="deck-list panel">
        <div className="panel-head">
          <h2>Decks</h2>
          <button className="btn small" onClick={() => create()}>+ New</button>
        </div>
        {userDecks.length > 0 && <div className="list-label">Your decks</div>}
        {userDecks.map((d) => (
          <button key={d.id} className={`deck-row ${d.id === deck.id ? 'on' : ''}`} onClick={() => setSelId(d.id)}>
            <span>{d.name}</span><span className={validateDeck(d.cards).length ? 'bad' : 'ok'}>{d.cards.length}/{DECK_SIZE}</span>
          </button>
        ))}
        <div className="list-label">Starter decks</div>
        {PRESET_DECKS.map((d) => (
          <button key={d.id} className={`deck-row ${d.id === deck.id ? 'on' : ''}`} onClick={() => setSelId(d.id)}>
            <span>{d.name}</span><span className="ok">{d.cards.length}/{DECK_SIZE}</span>
          </button>
        ))}
      </aside>

      <section className="builder-pool">
        <FilterBar f={f} setF={setF} />
        {!pool.length && (
          <p className="muted empty-collection">{Object.keys(owned).length ? 'No cards in your collection match those filters.' : 'Your collection is empty. Cards come from prize packs at the end of each game; open some to start building decks.'}</p>
        )}
        <div className="card-grid compact">
          {pool.map((c) => {
            const n = counts[c.id] ?? 0;
            const full = n >= limit(c.id) || deck.cards.length >= DECK_SIZE;
            return (
              <div key={c.id} className={`grid-card ${editable && !full ? 'addable' : ''} ${n ? 'in-deck' : ''}`}>
                <CardImg card={c} onClick={() => (editable ? add(c.id) : setZoom(c))} title={editable ? `Add ${c.name}` : c.name} />
                {editable
                  ? <CardStepper name={c.name} inDeck={n} owned={owned[c.id] ?? 0} canAdd={!full} onAdd={() => add(c.id)} onRemove={() => remove(c.id)} />
                  : <span className="copies">{n}/{owned[c.id] ?? 0}</span>}
                <button className="info-btn" title="Details" onClick={() => setZoom(c)}>i</button>
              </div>
            );
          })}
        </div>
      </section>

      <aside className="deck-panel panel">
        {editable
          ? <input className="deck-name" value={deck.name} onChange={(e) => update(deck.cards, e.target.value)} />
          : <h2 className="deck-name-static">{deck.name}</h2>}
        <div className="deck-stats">
          <span className={deck.cards.length === DECK_SIZE ? 'ok' : 'bad'}>{deck.cards.length}/{DECK_SIZE} cards</span>
          <span>{creatures} husks</span>
          <span>{deck.cards.length - creatures} spells</span>
        </div>
        <DeckRegions cards={deck.cards} />
        {!editable && <p className="muted small">Starter decks are read-only and can only be used for duels. Your own decks are built from the cards you have earned.</p>}
        <div className="deck-entries">
          {entries.map(({ c, n }) => (
            <div key={c.id} className={`deck-entry region-edge-${c.region}`}>
              <span className="entry-stat">{c.type === 'creature' ? c.power : c.cost}</span>
              <button className="entry-name" onClick={() => setZoom(c)} title={c.text}>
                {c.name}<small>{typeLabel(c)}</small>
              </button>
              <span className="entry-n">×{n}</span>
              {editable && (
                <span className="entry-btns">
                  <button onClick={() => remove(c.id)} aria-label={`Remove ${c.name}`}>−</button>
                  <button onClick={() => add(c.id)} disabled={n >= limit(c.id) || deck.cards.length >= DECK_SIZE} aria-label={`Add ${c.name}`}>+</button>
                </span>
              )}
            </div>
          ))}
          {!entries.length && <p className="muted small">Click cards in the pool to add them. {DECK_SIZE} cards, up to {MAX_COPIES} copies each.</p>}
        </div>
        {errors.length > 0 && deck.cards.length > 0 && <ul className="errors">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        <div className="deck-actions">
          <button className="btn small" title="Copy this decklist to the clipboard as text" onClick={exportList} disabled={!deck.cards.length}>{copied === 'ok' ? 'Copied!' : copied === 'fail' ? 'Copy failed' : 'Export'}</button>
          {editable && <button className="btn small" title="Fill this deck from your collection (up to 3 copies each)" onClick={autoBuild} disabled={!ownedList.length}>Auto-build</button>}
          {editable && <button className="btn small" onClick={() => create(deck)}>Duplicate</button>}
          {editable && <button className="btn small ghost" onClick={() => update([])}>Clear</button>}
          {editable && <button className="btn small danger" onClick={del}>Delete</button>}
        </div>
      </aside>
      {zoom && (
        <CardZoom card={zoom} onClose={close}>
          {editable && zoom.type !== 'starter' && (
            <div className="zoom-actions">
              <button className="btn" onClick={() => add(zoom.id)} disabled={(counts[zoom.id] ?? 0) >= limit(zoom.id) || deck.cards.length >= DECK_SIZE}>Add to deck</button>
              <button className="btn ghost" onClick={() => remove(zoom.id)} disabled={!counts[zoom.id]}>Remove one</button>
              <span className="muted">In deck: {counts[zoom.id] ?? 0} · owned: {owned[zoom.id] ?? 0}</span>
            </div>
          )}
        </CardZoom>
      )}
    </div>
  );
}
