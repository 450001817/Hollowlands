import { CARDS, getCard, isConstructedLegal } from './cards';
import { readItem, writeItem } from '../storage';

export const DECK_SIZE = 20;
export const MAX_COPIES = 3;
/** Most copies of a card a deck may hold (Legendaries: 1). */
export const copyLimit = (d: { maxCopies?: number }) => d.maxCopies ?? MAX_COPIES;

export interface DeckList {
  id: string; name: string; cards: string[]; preset?: boolean;
  /** A challenge bot: its plan in a line, and the card that stands for it. */
  challenge?: boolean; blurb?: string; signature?: string;
}

export function validateDeck(cards: string[]): string[] {
  const errors: string[] = [];
  if (cards.length !== DECK_SIZE) errors.push(`Deck must have exactly ${DECK_SIZE} cards (has ${cards.length}).`);
  const counts = countCards(cards);
  for (const [id, n] of Object.entries(counts)) {
    const d = CARDS.find((c) => c.id === id);
    if (!d) { errors.push(`Unknown card: ${id}`); continue; }
    if (!isConstructedLegal(d)) errors.push(`${d.name} is not legal in constructed.`);
    const max = copyLimit(d);
    if (n > max) errors.push(max === 1 ? `${d.name} is Legendary: only 1 copy allowed (has ${n}).` : `At most ${max} copies of ${d.name} (has ${n}).`);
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

/** Challenge bots: the strongest decks in the game, tuned by simulation (src/bench/deck-gauntlet.test.ts). */
export const CHALLENGE_DECKS: DeckList[] = ([
  ['challenge-fae', 'Fae Spellweavers', 'ArchFae', 'Every Fae makes spells cheaper. Unicorns and Spriggans hold the back row while Smite and Battle clear the way.', [
    ['FaeFairy', 3], ['FaeUnicorn', 2], ['ArchFae', 3], ['FaeSpriggan', 2], ['Djinn', 2], ['SmiteTheMighty', 2], ['Battle', 2], ['Empower', 1],
    ['LightningStrike', 1], ['Swiftness', 2]]],
  ['challenge-blood', 'Blood Covenant', 'VampireDeathlord', 'Death feeds it: Blud Lords sacrifice to kill, Vampires rise whenever a husk falls, and the Goliath marches over the bodies.', [
    ['HighBludLord', 3], ['UndeadGoliath', 3], ['VampireSpawn', 3], ['VampireDeathlord', 3], ['Bloodsurge', 3], ['Bloodboil', 3], ['SoulHarvest', 2]]],
  ['challenge-dragons', 'Dragon Roost', 'PrimevalDragon', 'Three breeds of dragon behind a wall of Unicorns, with Thrulls to feed the Primeval Dragon.', [
    ['PrimevalDragon', 3], ['GreenDragon', 3], ['CoralDragon', 3], ['FaeUnicorn', 3], ['Thrull', 3], ['Battle', 3], ['Bloodsurge', 2]]],
  ['challenge-frost', 'Frozen Court', 'SnowHag', 'Allure drags your husks onto Snow Hag\'s defenders, and Arctic Wind and Pitfall stop whatever gets through.', [
    ['SnowHag', 3], ['FaeUnicorn', 3], ['FaeSpriggan', 3], ['PrimevalDragon', 3], ['GoatBrute', 3], ['ArcticWind', 3], ['Pitfall', 2]]],
  ['challenge-shadow', 'Shadow Ambush', 'GreenDragon', 'Face-down husks you can\'t read: Forest Drakes, Fear and Green Dragons flip up far stronger than they looked.', [
    ['GreenDragon', 3], ['Fear', 3], ['ForestDrake', 3], ['FaeSpriggan', 3], ['ArchFae', 2], ['Stalk', 2], ['AcidPit', 2], ['Battle', 2]]],
] as [string, string, string, string, [string, number][]][]).map(([id, name, signature, blurb, list]) => ({ ...preset(id, name, list), preset: false, challenge: true, signature, blurb }));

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
