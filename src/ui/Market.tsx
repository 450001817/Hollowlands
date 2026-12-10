// The daily market: today's husk merchant, the 7 cards on their stall, and packs, all for Pure Soul.
import { useEffect, useState } from 'react';
import { type OpenedPack, type PackSet, PACK_SET_NAMES, loadCollection } from '../campaign/campaign';
import { REGION_INFO } from '../campaign/regions';
import { getCard } from '../game/cards';
import { copyLimit } from '../game/decks';
import { PACK_PRICE, RARITY_NAME, dissolveValue, marketRarity, merchantOf, nextRotation, packSetsOf, priceOf, stockOf } from '../market/market';
import { boughtSlots, buyCard, buyPack, pureSoul, useMarket } from '../market/client';
import { CardImg, CardZoom, useZoom } from './cardui';
import { PackImg, PackOpening } from './PackOpening';
import { sfx } from './sound';
import './campaign.css';
import './market.css';

/** Scenes painted for each region (public/regions/<region>/s0-s14.png). */
const REGION_SCENES = 15;

/** An amount of Pure Soul, with its mark. */
export function PureSoul({ n, className = '' }: { n: number; className?: string }) {
  return <span className={`pure-soul ${className}`} title="Pure Soul"><i className="ps-mark" aria-hidden />{n.toLocaleString()}<span className="ps-unit"> PS</span></span>;
}

/** "5h 12m" until the next stall. */
function useCountdown() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30e3); return () => clearInterval(t); }, []);
  const left = Math.max(0, nextRotation(now) - now);
  const h = Math.floor(left / 3600e3), m = Math.floor((left % 3600e3) / 60e3);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function Market() {
  const day = useMarket();
  const merchant = merchantOf(day);
  const stock = stockOf(day);
  const bought = boughtSlots(day);
  const owned = loadCollection();
  const wallet = pureSoul();
  const countdown = useCountdown();
  const { zoom, setZoom, close } = useZoom();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [opening, setOpening] = useState<{ pack: OpenedPack; n: number; revealed: boolean } | null>(null);
  const tint = REGION_INFO[merchant.region].tint;
  /** A scene from the merchant's region behind the stall, picked afresh each visit. */
  const [scene] = useState(() => Math.floor(Math.random() * REGION_SCENES));

  const run = async (f: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try { await f(); } catch (e) { setMsg((e as Error).message); sfx('error'); } finally { setBusy(false); }
  };
  const buy = (slot: number) => run(async () => {
    const id = await buyCard(day, slot);
    sfx('newCard');
    setMsg(`${getCard(id).name} joins your collection.`);
  });
  const pack = (set: PackSet) => run(async () => {
    const p = await buyPack(day, set);
    setOpening((o) => ({ pack: p, n: (o?.n ?? 0) + 1, revealed: false }));
  });

  return (
    <div className="market-scene" style={{ '--tint': tint } as React.CSSProperties}>
      <img className="market-bg" src={`regions/${merchant.region}/s${scene}.png`} alt="" draggable={false} />
      <div className="market-shade" />
      <img className="market-merchant" src={`merchants/${merchant.sprite}.png`} alt={`${merchant.name}, ${merchant.title}`} draggable={false} />
      <div className="market market-box panel">
      <section className="market-stall">
        <div className="merchant-talk">
          <p className="market-kicker">Today's market · {REGION_INFO[merchant.region].name}</p>
          <h1>{merchant.name} <small>{merchant.title}</small></h1>
          <p className="merchant-speech">“{merchant.greeting}”</p>
          <div className="market-meta">
            <span>You have <PureSoul n={wallet} className="big" /></span>
            <span className="muted">A new merchant arrives in {countdown}</span>
          </div>
        </div>
      </section>

      <h2 className="market-h">Today's wares</h2>
      <div className="market-wares">
        {stock.map((id, slot) => {
          const card = getCard(id), rarity = marketRarity(id), price = priceOf(id);
          const have = owned[id] ?? 0, max = copyLimit(card);
          const sold = bought.includes(slot), full = have >= max;
          return (
            <div key={slot} className={`ware rarity-${rarity}${sold ? ' sold' : ''}`}>
              <CardImg card={card} onClick={() => setZoom(card)} />
              <div className="ware-info">
                <span className={`rarity-tag rarity-${rarity}`}>{RARITY_NAME[rarity]}</span>
                <span className="muted small">Owned {have}/{max}</span>
              </div>
              <button className="btn primary ware-buy" disabled={busy || sold || full || wallet < price} onClick={() => buy(slot)}
                title={sold ? 'Sold to you today' : full ? 'You own every copy you can use' : wallet < price ? 'Not enough Pure Soul' : `Buy ${card.name}`}>
                {sold ? 'Sold' : full ? 'Owned' : <>Buy <PureSoul n={price} /></>}
              </button>
            </div>
          );
        })}
      </div>

      <h2 className="market-h">Packs <span className="muted small">3 cards each</span></h2>
      <div className="market-packs">
        {packSetsOf(day).map((set) => (
          <div key={set} className="market-pack">
            <button className="pack-choice" disabled={busy || wallet < PACK_PRICE || (!!opening && !opening.revealed)} onClick={() => pack(set)} title={PACK_SET_NAMES[set]}>
              <PackImg set={set} />
            </button>
            <span>{PACK_SET_NAMES[set]}</span>
            <button className="btn primary" disabled={busy || wallet < PACK_PRICE || (!!opening && !opening.revealed)} onClick={() => pack(set)}>Buy <PureSoul n={PACK_PRICE} /></button>
          </div>
        ))}
        <div className="market-aside">
          {msg && <p className="market-msg" role="status">{msg}</p>}
          <p className="market-note muted small">
            Pure Soul comes from cards you can't use: every copy you gain beyond your 3rd (or your 1st of a Legendary) dissolves into half its value.
            Commons sell for <PureSoul n={10} />, Uncommons <PureSoul n={50} />, Rares <PureSoul n={100} /> and Legendaries <PureSoul n={500} />.
          </p>
        </div>
      </div>


      {opening && (
        <div className="market-opening" onClick={() => opening.revealed && setOpening(null)}>
          <PackOpening key={opening.n} pack={opening.pack} packImg={(cls) => <PackImg set={opening.pack.set} className={cls} />}
            onRevealed={() => setOpening((o) => o && { ...o, revealed: true })} />
          {opening.revealed && (
            <div className="market-opening-foot" onClick={(e) => e.stopPropagation()}>
              {!!opening.pack.pureSoul && <span>Extra copies dissolved into <PureSoul n={opening.pack.pureSoul} /></span>}
              <button className="btn primary" onClick={() => setOpening(null)}>Done</button>
            </div>
          )}
        </div>
      )}
      {zoom && (
        <CardZoom card={zoom} onClose={close}>
          <p className="muted small">{RARITY_NAME[marketRarity(zoom.id)]} · sells for {priceOf(zoom.id)} PS · an extra copy dissolves into {dissolveValue(zoom.id)} PS</p>
        </CardZoom>
      )}
      </div>
    </div>
  );
}
