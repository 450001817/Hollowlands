// Card art is fetched in the background soon after the game opens, a few images at a time, so the deck builder,
// drafts and battles show their cards at once instead of waiting on each one. (The server lets browsers keep the art,
// so this happens once; later visits load it from the browser's cache.)
import { CARDS } from '../game/cards';

const AT_ONCE = 4;
let started = false;

export function warmCardArt(delayMs = 1500) {
  if (started || typeof Image === 'undefined') return;
  started = true;
  const urls = [...new Set(['cards/CardBack.png?v=2', ...CARDS.map((c) => c.img)])];
  let next = 0;
  const fetchOne = () => {
    if (next >= urls.length) return;
    const img = new Image();
    img.decoding = 'async';
    img.onload = img.onerror = () => { setTimeout(fetchOne, 0); };
    img.src = urls[next++];
  };
  setTimeout(() => { for (let k = 0; k < AT_ONCE; k++) fetchOne(); }, delayMs);
}
