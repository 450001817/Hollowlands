import { useMemo, useState } from 'react';
import { loadCollection } from '../campaign/campaign';
import { CardImg, CardZoom, FilterBar, REGIONS, defaultFilters, useFilteredCards, useZoom } from './cardui';
import { CARDS, REGION_NAMES } from '../game/cards';

/** Your permanent collection: only the cards you have opened from prize packs. */
export function CardPool() {
  const owned = useMemo(() => loadCollection(), []);
  const [f, setF] = useState(defaultFilters);
  const list = useFilteredCards(f, false, owned);
  const { zoom, setZoom, close } = useZoom();
  const kinds = Object.values(owned).filter((n) => n > 0).length;
  const copies = Object.values(owned).reduce((a, n) => a + n, 0);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Your Collection</h1>
        <span className="muted">{copies} card{copies === 1 ? '' : 's'} ({kinds} different) · click a card for details</span>
      </div>
      {copies === 0 ? (
        <div className="panel empty-collection">
          <h2>Your collection is empty</h2>
          <p>Cards are earned from prize packs. Play a game to the end: the Champion opens three packs, and everyone else opens one for each champion point. Every card you open joins your collection for good, ready for your decks.</p>
        </div>
      ) : (
        <>
          <div className="region-depth" title="Cards you own from each region (husks fight at +1 Power in their home region)">
            {REGIONS.map((r) => { const n = CARDS.filter((c) => c.region === r).reduce((a, c) => a + (owned[c.id] ?? 0), 0); return <span key={r} className={`rd region-${r}`}>{REGION_NAMES[r]} <b>{n}</b></span>; })}
          </div>
          <FilterBar f={f} setF={setF} />
          <div className="card-grid">
            {list.map((c) => (
              <div key={c.id} className="grid-card">
                <CardImg card={c} onClick={() => setZoom(c)} />
                <span className="copies">×{owned[c.id]}</span>
              </div>
            ))}
            {!list.length && <p className="muted">No cards match those filters.</p>}
          </div>
        </>
      )}
      {zoom && <CardZoom card={zoom} onClose={close} />}
    </div>
  );
}
