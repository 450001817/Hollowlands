import { describe, expect, it } from 'vitest';
import { SONGS, checkSong, type Song } from './songs';

const all: Song[] = [SONGS.menu, ...Object.values(SONGS.explore), ...Object.values(SONGS.battle)];

describe('music', () => {
  it.each(all.map((s) => [s.title, s] as const))('%s is written correctly (every bar adds up, notes in range)', (_, song) => {
    expect(checkSong(song)).toEqual([]);
  });
  it('every place has its own exploration and battle theme', () => {
    const titles = all.map((s) => s.title);
    expect(new Set(titles).size).toBe(titles.length);
  });
  it('battle themes are faster than their exploration themes, with their own melodies', () => {
    for (const place of Object.keys(SONGS.explore) as (keyof typeof SONGS.explore)[]) {
      const ex = SONGS.explore[place], ba = SONGS.battle[place];
      expect(ba.bpm).toBeGreaterThan(ex.bpm * 1.6);
      const lines = (s: Song) => new Set(s.loop.flatMap((x) => x.tracks.map((t) => t.notes)));
      const shared = [...lines(ba)].filter((n) => lines(ex).has(n));
      expect(shared).toEqual([]);
    }
  });
});
