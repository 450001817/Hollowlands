import { CARDS, getCard, isConstructedLegal } from './cards';
import { readItem, writeItem } from '../storage';

export const DECK_SIZE = 20;
export const MAX_COPIES = 3;

export interface DeckList { id: string; name: string; cards: string[]; preset?: boolean }

export function validateDeck(cards: string[]): string[] {
  const errors: string[] = [];
  if (cards.length !== DECK_SIZE) errors.push(`Deck must have exactly ${DECK_SIZE} cards (has ${cards.length}).`);
  const counts = countCards(cards);
  for (const [id, n] of Object.entries(counts)) {
    const d = CARDS.find((c) => c.id === id);
    if (!d) { errors.push(`Unknown card: ${id}`); continue; }
    if (!isConstructedLegal(d)) errors.push(`${d.name} is not legal in constructed.`);
    if (n > MAX_COPIES) errors.push(`At most ${MAX_COPIES} copies of ${d.name} (has ${n}).`);
  }
  return errors;
}

export function countCards(cards: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of cards) out[c] = (out[c] ?? 0) + 1;
  return out;
}

const preset = (id: string, name: string, list: [string, number][]): DeckList => ({
  id, name, preset: true, cards: list.flatMap(([c, n]) => Array(n).fill(c)),
});

export const PRESET_DECKS: DeckList[] = [
  preset('preset-goblins', 'Goblin Horde', [
    ['GoblinWarrior', 2], ['GoblinCultist', 2], ['GoblinMage', 2], ['GoblinLord', 2], ['GoblinBludfiend', 2],
    ['Ogre', 2], ['Drake', 1], ['CavernWarg', 2], ['Battle', 2], ['Bloodsurge', 1], ['LightningStrike', 2],
  ]),
  preset('preset-blood', 'Bloodflats Reapers', [
    ['BludHerald', 2], ['BludReaper', 2], ['Bludwurm', 1], ['Minotaur', 2], ['HighBludLord', 2], ['VampireSpawn', 2],
    ['UndeadGhoul', 2], ['Zombie', 2], ['BludRitual', 1], ['Bloodboil', 2], ['Bloodsurge', 2],
  ]),
  preset('preset-murk', 'Murk Stalkers', [
    ['ForestDrake', 2], ['MurkWarg', 2], ['ShadowBoar', 2], ['MurkGoblin', 2], ['ShadowGoblin', 2], ['HagoftheMurk', 2],
    ['Fear', 1], ['GiantSpider', 1], ['CorruptedTreant', 2], ['Stalk', 2], ['AcidPit', 1], ['ChokingVines', 1],
  ]),
  preset('preset-peaks', 'Frozen Peaks', [
    ['GoatMan', 2], ['GoatBrute', 2], ['GoatRitualist', 2], ['Wendigo', 1], ['Roc', 2], ['SnowHag', 2], ['FaeFairy', 2],
    ['FaeUnicorn', 1], ['UndeadHorseman', 1], ['Pitfall', 1], ['ArcticWind', 2], ['PrimortialRune', 1], ['Swiftness', 1],
  ]),
  preset('preset-vast', 'Drowned Vast', [
    ['GiantCrab', 2], ['SeaSerpent', 2], ['FamishedSirens', 2], ['GorgingFish', 2], ['CoralDragon', 1], ['RegalSiren', 1],
    ['AlluringSiren', 1], ['Waterhorse', 2], ['TheKraken', 1], ['LightKeeper', 1], ['Thrull', 1], ['Noyade', 1],
    ['MorbidCuriosity', 1], ['Ogre', 2],
  ]),
];

// v2: custom decks were wiped along with the collection (they could hold cards that were never earned).
const KEY = 'hollowlands.decks.v2';
try { localStorage.removeItem('hollowlands.decks.v1'); } catch { /* no storage (tests) */ }

export function loadDecks(): DeckList[] {
  try {
    const raw = readItem(KEY);
    const list: DeckList[] = raw ? JSON.parse(raw) : [];
    return list.filter((d) => d && Array.isArray(d.cards)).map((d) => ({ ...d, cards: d.cards.filter((c) => { try { getCard(c); return true; } catch { return false; } }) }));
  } catch { return []; }
}
export function saveDecks(decks: DeckList[]) {
  const next = JSON.stringify(decks.filter((d) => !d.preset));
  if (next !== readItem(KEY)) writeItem(KEY, next);
}
export function newDeckId() { return `deck-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`; }
