import { describe, expect, it } from 'vitest';
import { getCard } from './cards';
import { CHALLENGE_DECKS, PRESET_DECKS, validateDeck } from './decks';

describe('decks', () => {
  it('starter decks and challenge bots are all legal', () => {
    for (const d of [...PRESET_DECKS, ...CHALLENGE_DECKS]) expect(validateDeck(d.cards), d.name).toEqual([]);
  });
  it('five challenge bots, each with a plan and a signature card from its own list', () => {
    expect(CHALLENGE_DECKS).toHaveLength(5);
    for (const d of CHALLENGE_DECKS) {
      expect(d.challenge).toBe(true);
      expect(d.blurb).toBeTruthy();
      expect(d.cards).toContain(d.signature);
      expect(getCard(d.signature!).type).toBe('creature');
    }
    expect(new Set(CHALLENGE_DECKS.map((d) => d.id)).size).toBe(5);
  });
});
