// The game's music, written out as songs for the chiptune sequencer in music.ts.
//
// Notation: a track is a line of notes, `NOTE:steps`, where steps are 16th notes (16 to a bar), `r` is a rest and
// `|` marks a bar line (each bar must add up to 16; songs.test.ts checks every bar of every song). A length can be
// left off to reuse the previous one. Drum lines are 16 characters a bar:
//   k kick · s snare · h hat · o open hat · t low tom · T high tom · c crash · w wind/wave swell · . nothing
// Every song has a one-off intro, then loops its sections. Exploration themes are slow and spacious; battle themes are
// written separately in the same key and mood, with their own melodies, bass figures, drums and a breakdown.

export type Voice = 'square' | 'triangle' | 'pulse12' | 'pulse25';
export interface Track {
  voice: Voice;
  vol: number;
  notes: string;
  /** 'hold' sustains (leads, bass); 'pluck' decays (arps, chimes). */
  env?: 'hold' | 'pluck';
  /** Vibrato on long notes. */
  vib?: boolean;
  /** Send to the tempo-synced echo (0..1). */
  echo?: number;
  /** Fraction of each note's length that sounds (staccato < 1). */
  gate?: number;
}
export interface Arp { voice: Voice; vol: number; octave: number; every: number; order: number[]; len: number; echo?: number }
export interface Section { name: string; bars: number; chords: string[]; tracks: Track[]; arp?: Arp; drums?: string[][] }
export interface Song { title: string; bpm: number; intro?: Section; loop: Section[] }

// ───── notation helpers ─────
const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
export function midi(n: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(n);
  if (!m) throw new Error(`bad note "${n}"`);
  return PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (Number(m[3]) + 1);
}
const nameOf = (m: number) => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const up = (n: string, semis: number) => nameOf(midi(n) + semis);
export interface Ev { at: number; midi: number | null; len: number }
export function parseLine(s: string): { events: Ev[]; length: number; bars: number[] } {
  const events: Ev[] = [], bars: number[] = [];
  let at = 0, barStart = 0, lastLen = 4;
  for (const tok of s.split(/\s+/).filter(Boolean)) {
    if (tok === '|') { bars.push(at - barStart); barStart = at; continue; }
    const [n, l] = tok.split(':');
    const len = l ? Number(l) : lastLen;
    if (!(len > 0)) throw new Error(`bad length in "${tok}"`);
    lastLen = len;
    events.push({ at, midi: n === 'r' ? null : midi(n), len });
    at += len;
  }
  if (bars.length) bars.push(at - barStart);
  return { events, length: at, bars };
}
/** A chord's tones from its name (D, Dm, F#m, Bdim): root, third, fifth, octave. */
export function chordTones(ch: string, octave: number): number[] {
  const m = /^([A-G])(#|b)?(m|dim)?$/.exec(ch);
  if (!m) throw new Error(`bad chord "${ch}"`);
  const root = midi(`${m[1]}${m[2] ?? ''}${octave}`);
  return [root, root + (m[3] ? 3 : 4), root + (m[3] === 'dim' ? 6 : 7), root + 12];
}
const bars = (...b: string[]) => b.join(' | ');
/** Bass figures, one bar each, from the root note. */
const pump = (r: string) => Array(4).fill(`${r}:2 ${up(r, 12)}:2`).join(' ');                                    // octave eighths
const synco = (r: string) => `${r}:3 ${r}:3 ${r}:2 ${up(r, 12)}:2 ${r}:2 ${up(r, 7)}:2 ${up(r, 12)}:2`;          // a hunted, syncopated run
const drive = (r: string) => `${r}:2 ${r}:2 ${r}:2 ${r}:2 ${r}:2 ${r}:2 ${up(r, 7)}:2 ${up(r, 12)}:2`;          // relentless eighths
const surge = (r: string) => `${r}:3 ${up(r, 12)}:3 ${r}:3 ${up(r, 7)}:3 ${up(r, 12)}:4`;                         // swells in threes
const sway = (r: string) => `${r}:6 ${up(r, 7)}:6 ${r}:4`;                                                          // a slow rocking
const half = (r: string) => `${r}:8 ${up(r, 7)}:8`;
/** A crash on the section's first bar only. */
const crashFirst = (n: number) => ['c...............', ...Array(n - 1).fill('................')];
const withExtra = (s: Section, name: string, extra: Partial<Section> & { add?: Track[] }): Section =>
  ({ ...s, ...extra, name, tracks: [...s.tracks, ...(extra.add ?? [])] });

// Mix levels.
const LEAD = 0.055, HARM = 0.03, BASS = 0.17, ARP = 0.022;

// ════════════════════════════ The front ════════════════════════════

/** Landing and main menu: tense and mystical. D phrygian over a pedal D, a tritone (Ab) hanging above, a heartbeat. */
const MENU: Song = (() => {
  const chords = ['Dm', 'Eb', 'Dm', 'Cm', 'Bb', 'Eb', 'Gm', 'Dm'];
  const pedal: Track[] = [
    { voice: 'triangle', vol: 0.15, notes: 'D2:16', env: 'hold' },
    { voice: 'pulse12', vol: 0.016, notes: 'Ab3:16', env: 'hold' },
  ];
  const arp: Arp = { voice: 'pulse12', vol: 0.024, octave: 4, every: 2, order: [0, 1, 2, 1], len: 2, echo: 0.3 };
  return {
    title: 'The Gathering of Souls', bpm: 66,
    intro: { name: 'intro', bars: 2, chords: ['Dm', 'Dm'], tracks: pedal, drums: [['k..k............', 'k..k............']] },
    loop: [
      { name: 'A', bars: 8, chords, arp, tracks: [...pedal,
        { voice: 'pulse25', vol: 0.05, env: 'hold', vib: true, echo: 0.4, notes: bars(
          'A5:6 r:2 G5:2 F5:6', 'Eb5:12 r:4', 'D5:4 F5:4 A5:4 Bb5:4', 'G5:6 F5:2 Eb5:8',
          'D5:8 F5:4 Bb5:4', 'A5:8 G5:4 Eb5:4', 'D5:4 Eb5:4 D5:8', 'r:16') }],
        drums: [['k..k............']] },
      { name: 'B', bars: 8, chords, arp, tracks: [...pedal,
        { voice: 'pulse25', vol: 0.04, env: 'hold', vib: true, echo: 0.4, notes: bars(
          'F4:8 Eb4:8', 'D4:16', 'Bb3:8 C4:8', 'Eb4:16', 'D4:8 F4:8', 'G4:16', 'Bb3:8 A3:8', 'D4:16') }],
        drums: [['k..k............', 'k..k............', 'k..k............', 'k..k.......t....']] },
    ],
  };
})();

/** The Acropolis between runs: A minor, calm and watchful. */
const ACROPOLIS: Song = (() => {
  const chords = ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'E'];
  const bass: Track = { voice: 'triangle', vol: 0.15, env: 'hold', notes: bars(half('A1'), half('F1'), half('C2'), half('G1'), half('A1'), half('F1'), half('D2'), half('E2')) };
  const arp: Arp = { voice: 'pulse12', vol: 0.022, octave: 4, every: 2, order: [0, 1, 2, 3, 2, 1], len: 2, echo: 0.25 };
  return {
    title: 'Marble and Ash', bpm: 72,
    intro: { name: 'intro', bars: 2, chords: ['Am', 'Am'], arp, tracks: [{ ...bass, notes: 'A1:16' }] },
    loop: [
      { name: 'A', bars: 8, chords, arp, tracks: [bass,
        { voice: 'pulse25', vol: 0.045, env: 'hold', vib: true, echo: 0.35, notes: bars(
          'A4:4 C5:4 E5:8', 'F5:6 E5:2 C5:8', 'G5:6 F5:2 E5:4 D5:4', 'D5:12 r:4',
          'A4:4 C5:4 E5:4 A5:4', 'G5:6 F5:2 E5:8', 'F5:4 E5:4 D5:4 C5:4', 'B4:8 G#4:8') }] },
      { name: 'B', bars: 8, chords, arp, tracks: [bass,
        { voice: 'pulse12', vol: 0.035, env: 'hold', vib: true, echo: 0.4, notes: bars(
          'C5:16', 'A4:16', 'G4:16', 'B4:16', 'C5:16', 'A4:16', 'A4:16', 'G#4:16') }],
        drums: [['k.......k.......']] },
    ],
  };
})();

/** Duels in the Acropolis: D phrygian, ceremonial and tense, with a raised (A major) turn for the climax. */
const ACROPOLIS_BATTLE: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Dm', 'Eb', 'Dm', 'Eb', 'Bb', 'Cm', 'Eb', 'Dm'],
    arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 1, 2, 1], len: 1 },
    tracks: [
      { voice: 'square', vol: 0.048, env: 'hold', vib: true, echo: 0.2, notes: bars(
        'D5:2 D5:2 A5:4 G5:2 F5:2 Eb5:4', 'G5:6 Bb5:2 Eb6:8', 'D6:2 C6:2 A5:4 Bb5:2 A5:2 F5:4', 'G5:8 Eb5:8',
        'F5:2 Bb5:2 D6:4 C6:2 Bb5:2 A5:4', 'G5:6 Eb5:2 C5:8', 'Eb5:2 G5:2 Bb5:2 Eb6:2 D6:4 Bb5:4', 'A5:16') },
      { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.8, notes: bars(pump('D2'), pump('Eb2'), pump('D2'), pump('Eb2'), pump('Bb1'), pump('C2'), pump('Eb2'), pump('D2')) },
    ],
    drums: [['k...s.k.k...s...', 'k...s.k.k...s...', 'k...s.k.k...s...', 'k...s.k.k...s.s.'], ['h.h.h.h.h.h.h.h.'], crashFirst(8)],
  };
  return {
    title: 'Before the Throne', bpm: 142,
    intro: { name: 'intro', bars: 2, chords: ['Dm', 'Dm'], tracks: [{ voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.8, notes: bars(pump('D2'), pump('D2')) }],
      drums: [['c...k...k...k.k.', 'k...k...s.s.ssss']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Gm', 'Gm', 'Eb', 'Eb', 'Cm', 'Bb', 'A', 'A'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 2, 1, 3], len: 1 },
        tracks: [
          { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.3, notes: bars(
            'G5:4 A5:4 Bb5:8', 'D6:6 C6:2 Bb5:8', 'Eb6:8 D6:4 Bb5:4', 'G5:16',
            'C6:4 D6:4 Eb6:8', 'F6:6 D6:2 Bb5:8', 'C#6:4 E6:4 A6:8', 'G6:4 E6:4 C#6:8') },
          { voice: 'pulse12', vol: HARM, env: 'hold', notes: bars('Bb4:16', 'D5:16', 'G4:16', 'Bb4:16', 'Eb5:16', 'D5:16', 'E5:16', 'A4:16') },
          { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.8, notes: bars(pump('G1'), pump('G1'), pump('Eb2'), pump('Eb2'), pump('C2'), pump('Bb1'), pump('A1'), pump('A1')) },
        ],
        drums: [['k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s.s.ssssTTtt'], ['h.h.h.h.h.h.h.h.'], crashFirst(8)] },
      A,
      { name: 'C', bars: 4, chords: ['Dm', 'Eb', 'Dm', 'A'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 2, order: [0, 1, 2, 1], len: 2, echo: 0.4 },
        tracks: [
          { voice: 'triangle', vol: 0.17, env: 'hold', notes: bars('D2:16', 'Eb2:16', 'D2:16', 'A1:8 A1:2 A1:2 A1:2 A1:2') },
          { voice: 'pulse12', vol: 0.02, env: 'hold', notes: 'Ab3:16' },
        ],
        drums: [['k..k....k..k....', 'k..k....k..k....', 'k..k....k..k....', 'k..k..s.s.ssssss']] },
    ],
  };
})();

// ════════════════════════════ The Bloodflats ════════════════════════════
// D harmonic minor: the raised C# against Bb gives it its scorched, ancient sound.

const BLOODFLATS: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Dm', 'Dm', 'Bb', 'A', 'Gm', 'Dm', 'Bb', 'A'],
    tracks: [
      { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.35, notes: bars(
        'D5:6 E5:2 F5:4 E5:2 D5:2', 'C#5:6 D5:2 A4:8', 'r:2 Bb4:2 C#5:2 D5:2 E5:4 F5:4', 'E5:12 r:4',
        'G5:6 F5:2 E5:4 D5:4', 'F5:4 E5:2 D5:2 A4:8', 'Bb4:4 C#5:4 D5:4 E5:4', 'E5:4 C#5:4 A4:8') },
      { voice: 'triangle', vol: BASS, env: 'hold', gate: 0.9, notes: bars(
        'D2:6 D2:2 A2:4 D2:4', 'D2:6 D2:2 C#3:4 A2:4', 'Bb1:6 Bb1:2 F2:4 Bb1:4', 'A1:6 A1:2 E2:4 C#2:4',
        'G1:6 G1:2 D2:4 G1:4', 'D2:6 D2:2 A2:4 F2:4', 'Bb1:6 Bb1:2 F2:4 D2:4', 'A1:8 A1:4 C#2:4') },
      { voice: 'pulse12', vol: 0.024, env: 'hold', notes: bars('F4:16', 'F4:16', 'D4:16', 'C#4:16', 'Bb3:16', 'F4:16', 'D4:16', 'C#4:16') },
    ],
    drums: [['k.......t.......', 'k.......t.....t.']],
  };
  return {
    title: 'The Red Waste', bpm: 76,
    intro: { name: 'intro', bars: 2, chords: ['Dm', 'A'], tracks: [
      { voice: 'triangle', vol: BASS, env: 'hold', notes: bars('D2:16', 'D2:16') },
      { voice: 'pulse12', vol: 0.024, env: 'hold', notes: bars('A3:16', 'C#4:16') }],
      drums: [['t.......t...t...', 't.......t.t.T.t.']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Gm', 'Gm', 'Dm', 'Dm', 'Bb', 'C', 'A', 'A'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 2, order: [0, 1, 2, 3, 2, 1], len: 2, echo: 0.3 },
        tracks: [
          { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.35, notes: bars(
            'Bb5:4 A5:4 G5:4 F5:4', 'E5:6 F5:2 G5:8', 'A5:8 F5:4 D5:4', 'E5:4 F5:4 E5:4 D5:4',
            'D5:6 C#5:2 D5:4 F5:4', 'E5:6 D5:2 C5:8', 'C#5:4 D5:4 E5:4 G5:4', 'F5:2 E5:2 C#5:4 A4:8') },
          { voice: 'triangle', vol: BASS, env: 'hold', gate: 0.9, notes: bars(
            'G1:8 D2:8', 'G1:8 Bb1:8', 'D2:8 A1:8', 'D2:8 F2:8', 'Bb1:8 F2:8', 'C2:8 G2:8', 'A1:8 E2:8', 'A1:4 A1:4 C#2:4 E2:4') },
        ],
        drums: [['k.......k...t...', 'k.......k...t.t.']] },
      withExtra(A, 'A2', { arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 2, order: [0, 1, 2, 1], len: 2, echo: 0.3 },
        drums: [['k.......t...k...', 'k.......t.t.T.t.']] }),
    ],
  };
})();

const BLOODFLATS_BATTLE: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Dm', 'Dm', 'Bb', 'A', 'Dm', 'Dm', 'Gm', 'A'],
    arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 1, 2, 1], len: 1 },
    tracks: [
      { voice: 'square', vol: 0.048, env: 'hold', vib: true, echo: 0.2, notes: bars(
        'D5:2 D5:2 F5:2 A5:4 G5:2 F5:2 E5:2', 'F5:6 E5:2 D5:4 A4:4', 'Bb4:2 D5:2 F5:2 Bb5:4 A5:2 G5:2 F5:2', 'E5:6 F5:2 E5:4 C#5:4',
        'D5:2 D5:2 F5:2 A5:4 Bb5:2 A5:2 G5:2', 'A5:6 F5:2 D5:8', 'G5:2 Bb5:2 A5:2 G5:2 F5:2 E5:2 D5:2 E5:2', 'C#5:8 E5:4 A5:4') },
      { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.8, notes: bars(pump('D2'), pump('D2'), pump('Bb1'), pump('A1'), pump('D2'), pump('D2'), pump('G1'), pump('A1')) },
    ],
    drums: [['k...s.k.k...s...', 'k...s.k.k...s.h.'], ['h.h.h.h.h.h.h.h.'], crashFirst(8)],
  };
  return {
    title: 'Blood on the Salt', bpm: 148,
    intro: { name: 'intro', bars: 2, chords: ['Dm', 'Dm'], tracks: [{ voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.8, notes: bars(pump('D2'), pump('D2')) }],
      drums: [['c...k...k...k.k.', 'k...k...s.s.ssss']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Gm', 'Gm', 'Dm', 'Dm', 'Bb', 'C', 'A', 'A'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 2, 1, 3], len: 1 },
        tracks: [
          { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.3, notes: bars(
            'G5:4 Bb5:4 D6:6 C6:2', 'Bb5:4 A5:4 G5:8', 'F5:4 A5:4 D6:6 C#6:2', 'D6:8 A5:8',
            'Bb5:4 A5:2 G5:2 F5:4 D5:4', 'E5:4 G5:4 C6:8', 'C#6:4 Bb5:4 A5:4 G5:4', 'F5:2 E5:2 F5:2 G5:2 A5:8') },
          { voice: 'pulse12', vol: HARM, env: 'hold', notes: bars(
            'D5:4 G5:4 Bb5:6 A5:2', 'G5:4 F5:4 D5:8', 'D5:4 F5:4 A5:6 A5:2', 'A5:8 F5:8',
            'F5:4 F5:2 D5:2 D5:4 Bb4:4', 'C5:4 E5:4 G5:8', 'A5:4 G5:4 E5:4 C#5:4', 'D5:2 C#5:2 D5:2 E5:2 E5:8') },
          { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.8, notes: bars(pump('G1'), pump('G1'), pump('D2'), pump('D2'), pump('Bb1'), pump('C2'), pump('A1'), pump('A1')) },
        ],
        drums: [['k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s..kk.k.s...', 'k.k.s.s.ssssTTtt'], ['h.h.h.h.h.h.h.h.'], crashFirst(8)] },
      A,
      { name: 'C', bars: 4, chords: ['Bb', 'A', 'Bb', 'A'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 4, order: [0, 1, 2, 1], len: 4, echo: 0.4 },
        tracks: [
          { voice: 'triangle', vol: 0.18, env: 'hold', notes: bars('Bb1:16', 'A1:16', 'Bb1:16', 'A1:8 A1:2 A1:2 A1:2 A1:2') },
          { voice: 'pulse12', vol: 0.035, env: 'hold', vib: true, echo: 0.45, notes: bars('D6:8 C#6:8', 'D6:4 E6:4 F6:8', 'D6:8 C#6:8', 'E6:16') },
        ],
        drums: [['k.......s.......', 'k.......s.......', 'k.......s.......', 's.s.s.s.ssssT.t.']] },
    ],
  };
})();

// ════════════════════════════ The Dark Forest ════════════════════════════
// E dorian: the raised C# keeps it uncanny rather than sad; a murmur of fast arpeggios runs under everything.

const DARK_FOREST: Song = (() => {
  const murmur: Arp = { voice: 'pulse12', vol: 0.02, octave: 4, every: 1, order: [0, 2, 3, 1, 2, 0], len: 1 };
  const A: Section = {
    name: 'A', bars: 8, chords: ['Em', 'A', 'Em', 'A', 'G', 'D', 'Em', 'Bm'], arp: murmur,
    tracks: [
      { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.4, notes: bars(
        'B4:6 E5:2 D5:4 B4:4', 'C#5:6 E5:2 A4:8', 'G4:2 A4:2 B4:4 D5:4 E5:4', 'F#5:8 E5:4 C#5:4',
        'D5:6 B4:2 G4:8', 'F#4:4 A4:4 D5:4 C#5:4', 'B4:12 r:4', 'r:4 D5:2 C#5:2 B4:8') },
      { voice: 'triangle', vol: 0.15, env: 'hold', notes: bars(
        'E2:10 B2:6', 'A1:10 E2:6', 'E2:10 B2:6', 'A1:10 C#2:6', 'G1:10 D2:6', 'D2:10 A2:6', 'E2:10 B2:6', 'B1:10 F#2:6') },
    ],
    drums: [['..h...h...h...h.'], ['................', '............t...']],
  };
  return {
    title: 'Where the Murk Listens', bpm: 88,
    intro: { name: 'intro', bars: 2, chords: ['Em', 'Em'], arp: murmur, tracks: [{ voice: 'triangle', vol: 0.15, env: 'hold', notes: bars('E2:16', 'E2:16') }],
      drums: [['..h...h...h...h.']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['G', 'A', 'Bm', 'Bm', 'G', 'A', 'Em', 'Em'],
        arp: { voice: 'pulse12', vol: 0.02, octave: 4, every: 2, order: [0, 1, 2, 3], len: 2, echo: 0.3 },
        tracks: [
          { voice: 'pulse12', vol: 0.05, env: 'hold', vib: true, echo: 0.5, notes: bars(
            'D6:8 B5:8', 'C#6:8 A5:8', 'B5:4 D6:4 F#6:8', 'E6:4 D6:4 C#6:8', 'B5:8 G5:4 A5:4', 'C#6:6 B5:2 A5:8', 'G5:4 F#5:4 E5:8', 'E5:12 r:4') },
          { voice: 'pulse25', vol: 0.026, env: 'hold', notes: bars('G4:16', 'E4:16', 'F#4:16', 'D4:16', 'D4:16', 'C#4:16', 'B3:16', 'B3:16') },
          { voice: 'triangle', vol: 0.15, env: 'hold', notes: bars('G1:8 D2:8', 'A1:8 E2:8', 'B1:8 F#2:8', 'B1:8 D2:8', 'G1:8 D2:8', 'A1:8 E2:8', 'E2:8 B2:8', 'E2:16') },
        ],
        drums: [['..h...h...h...h.'], ['t...............', '................']] },
      withExtra(A, 'A2', { add: [{ voice: 'pulse12', vol: 0.024, env: 'hold', notes: bars('G4:16', 'E4:16', 'G4:16', 'E4:16', 'D4:16', 'F#4:16', 'G4:16', 'F#4:16') }] }),
    ],
  };
})();

const DARK_FOREST_BATTLE: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Em', 'D', 'C', 'D', 'Em', 'D', 'C', 'B'],
    arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 2, 1, 3], len: 1 },
    tracks: [
      { voice: 'square', vol: 0.048, env: 'hold', vib: true, echo: 0.2, notes: bars(
        'E5:2 r:1 E5:1 G5:2 B5:4 A5:2 G5:2 F#5:2', 'F#5:4 D5:4 A4:4 D5:4', 'E5:2 r:1 E5:1 G5:2 C6:4 B5:2 A5:2 G5:2', 'A5:8 F#5:4 D5:4',
        'E5:2 r:1 E5:1 G5:2 B5:4 C#6:2 D6:2 B5:2', 'A5:6 F#5:2 D5:8', 'G5:2 E5:2 G5:2 C6:2 B5:2 G5:2 E5:2 G5:2', 'F#5:6 D#5:2 B4:8') },
      { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.85, notes: bars(synco('E2'), synco('D2'), synco('C2'), synco('D2'), synco('E2'), synco('D2'), synco('C2'), synco('B1')) },
    ],
    drums: [['k..k..s.k.k...s.', 'k..k..s.k.k...s.', 'k..k..s.k.k...s.', 'k..k..s.k.k...s.', 'k..k..s.k.k...s.', 'k..k..s.k.k...s.', 'k..k..s.k.k...s.', 'k..k..s.s.ss.TTt'], ['h.h.h.h.h.h.h.h.'], crashFirst(8)],
  };
  return {
    title: 'Hunted Among the Roots', bpm: 150,
    intro: { name: 'intro', bars: 2, chords: ['Em', 'Em'], arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 2, 1, 3], len: 1 },
      tracks: [{ voice: 'triangle', vol: 0.18, env: 'hold', notes: bars('E2:16', 'E2:16') }],
      drums: [['t.t.T.t.t.T.T.t.', 't.t.T.t.ssssTTtt']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Am', 'Am', 'Em', 'Em', 'C', 'D', 'B', 'B'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 1, 2, 3, 2, 1], len: 1 },
        tracks: [
          { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.3, notes: bars(
            'A5:4 C6:4 E6:4 D6:2 C6:2', 'B5:4 A5:4 E5:8', 'G5:4 B5:4 E6:4 D6:2 B5:2', 'C#6:4 B5:4 G5:8',
            'C6:2 B5:2 A5:2 G5:2 E5:4 G5:4', 'F#5:2 G5:2 A5:2 B5:2 D6:8', 'D#6:8 B5:8', 'F#5:2 A5:2 B5:2 D#6:2 F#6:8') },
          { voice: 'square', vol: 0.026, env: 'hold', gate: 0.85, notes: bars(
            'r:8 E4:2 G4:2 A4:4', 'r:8 C5:2 B4:2 A4:4', 'r:8 B4:2 G4:2 E4:4', 'r:8 G4:2 A4:2 B4:4', 'r:16', 'r:16', 'B3:4 D#4:4 F#4:4 A4:4', 'B4:16') },
          { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.85, notes: bars(synco('A1'), synco('A1'), synco('E2'), synco('E2'), synco('C2'), synco('D2'), synco('B1'), synco('B1')) },
        ],
        drums: [['k...s..kk.k.s...'], ['hhhhhhhhhhhhhhhh'], crashFirst(8)] },
      A,
      { name: 'C', bars: 4, chords: ['Em', 'Em', 'C', 'B'],
        arp: { voice: 'pulse12', vol: 0.02, octave: 4, every: 1, order: [0, 2, 3, 1, 2, 0], len: 1 },
        tracks: [
          { voice: 'triangle', vol: 0.16, env: 'hold', notes: bars('E2:16', 'E2:16', 'C2:16', 'B1:16') },
          { voice: 'pulse12', vol: 0.035, env: 'hold', vib: true, echo: 0.5, notes: bars('E6:16', 'D6:16', 'C6:16', 'D#6:8 F#6:8') },
        ],
        drums: [['..h...h...h...h.', '..h...h...h...h.', '..h...h...h...h.', 't.t.T.t.ssssTTtt']] },
    ],
  };
})();

// ════════════════════════════ The Frozen Peaks ════════════════════════════
// B aeolian: wide-open space, high chimes with long echoes over a bass that barely moves.

const PEAKS: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Bm', 'G', 'D', 'A', 'Bm', 'Em', 'G', 'F#m'],
    tracks: [
      { voice: 'pulse12', vol: 0.05, env: 'pluck', echo: 0.55, notes: bars(
        'F#5:2 r:2 B5:2 r:2 D6:8', 'r:4 B5:2 r:2 G5:8', 'A5:2 r:2 D6:2 r:2 F#6:4 E6:4', 'C#6:12 r:4',
        'F#5:2 r:2 B5:2 r:2 D6:4 C#6:4', 'B5:8 G5:8', 'r:4 D6:2 r:2 B5:4 A5:4', 'A5:4 F#5:4 C#5:8') },
      { voice: 'triangle', vol: 0.16, env: 'hold', notes: bars('B1:16', 'G1:16', 'D2:16', 'A1:16', 'B1:16', 'E2:16', 'G1:16', 'F#1:16') },
      { voice: 'pulse25', vol: 0.02, env: 'hold', notes: bars('D4:16', 'D4:16', 'F#4:16', 'E4:16', 'D4:16', 'G4:16', 'D4:16', 'C#4:16') },
    ],
    drums: [['w...............', '................']],
  };
  return {
    title: 'The White Silence', bpm: 64,
    intro: { name: 'intro', bars: 2, chords: ['Bm', 'Bm'], tracks: [{ voice: 'triangle', vol: 0.16, env: 'hold', notes: bars('B1:16', 'B1:16') }],
      drums: [['w...............', '................']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Em', 'Em', 'Bm', 'Bm', 'G', 'A', 'Bm', 'Bm'],
        arp: { voice: 'pulse12', vol: 0.02, octave: 5, every: 4, order: [3, 2, 1, 2], len: 4, echo: 0.5 },
        tracks: [
          { voice: 'pulse25', vol: 0.05, env: 'hold', vib: true, echo: 0.4, notes: bars(
            'E5:6 F#5:2 G5:8', 'B5:6 A5:2 G5:4 F#5:4', 'F#5:12 E5:2 D5:2', 'B4:16',
            'G5:4 F#5:4 E5:4 D5:4', 'C#5:6 D5:2 E5:8', 'F#5:6 E5:2 D5:4 C#5:4', 'B4:12 r:4') },
          { voice: 'triangle', vol: 0.16, env: 'hold', notes: bars('E2:8 B1:8', 'E2:16', 'B1:8 F#2:8', 'B1:16', 'G1:16', 'A1:16', 'B1:8 F#2:8', 'B1:16') },
        ],
        drums: [['k.......h.......'], ['w...............', '................', '................', '................']] },
      withExtra(A, 'A2', { add: [{ voice: 'pulse25', vol: 0.022, env: 'hold', vib: true, echo: 0.3, notes: bars('D5:16', 'B4:16', 'A4:16', 'C#5:16', 'D5:16', 'B4:16', 'B4:16', 'A4:16') }] }),
    ],
  };
})();

const PEAKS_BATTLE: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Bm', 'Bm', 'G', 'A', 'Bm', 'Bm', 'Em', 'F#'],
    arp: { voice: 'pulse12', vol: ARP, octave: 5, every: 1, order: [3, 2, 1, 2], len: 1 },
    tracks: [
      { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.3, notes: bars(
        'B5:12 C#6:2 D6:2', 'C#6:8 A5:8', 'B5:12 A5:2 G5:2', 'A5:8 E5:8',
        'F#5:4 B5:4 D6:4 F#6:4', 'E6:8 D6:4 C#6:4', 'B5:8 G5:4 E5:4', 'A#5:8 C#6:4 F#6:4') },
      { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.75, notes: bars(drive('B1'), drive('B1'), drive('G1'), drive('A1'), drive('B1'), drive('B1'), drive('E2'), drive('F#1')) },
    ],
    drums: [['k.....k...s.....', 'k.....k...s...k.'], ['..h...h...h...h.'], crashFirst(8)],
  };
  return {
    title: 'Teeth of the Glacier', bpm: 140,
    intro: { name: 'intro', bars: 2, chords: ['Bm', 'Bm'], arp: { voice: 'pulse12', vol: ARP, octave: 5, every: 1, order: [3, 2, 1, 2], len: 1 },
      tracks: [{ voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.75, notes: bars(drive('B1'), drive('B1')) }],
      drums: [['c...............', 'k...k...s.s.ssss']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['G', 'A', 'F#m', 'Bm', 'G', 'A', 'F#', 'F#'],
        arp: { voice: 'pulse12', vol: ARP, octave: 5, every: 1, order: [0, 2, 3, 2], len: 1 },
        tracks: [
          { voice: 'square', vol: 0.048, env: 'hold', gate: 0.9, echo: 0.2, notes: bars(
            'D6:3 D6:3 B5:2 G5:4 A5:4', 'C#6:3 C#6:3 A5:2 E5:8', 'C#6:3 C#6:3 A5:2 F#5:4 G#5:4', 'D6:8 B5:8',
            'D6:3 D6:3 E6:2 F#6:4 G6:4', 'E6:3 E6:3 C#6:2 A5:8', 'F#6:4 E6:4 C#6:4 A#5:4', 'F#5:16') },
          { voice: 'pulse12', vol: HARM, env: 'hold', notes: bars('B4:16', 'C#5:16', 'A4:16', 'F#4:16', 'B4:16', 'C#5:16', 'A#4:16', 'C#5:16') },
          { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.75, notes: bars(drive('G1'), drive('A1'), drive('F#1'), drive('B1'), drive('G1'), drive('A1'), drive('F#1'), drive('F#1')) },
        ],
        drums: [['k.s.k.s.k.s.k.s.', 'k.s.k.s.k.s.k.s.', 'k.s.k.s.k.s.k.s.', 'k.s.k.s.k.s.k.s.', 'k.s.k.s.k.s.k.s.', 'k.s.k.s.k.s.k.s.', 'k.s.k.s.k.s.k.s.', 'ss.sss.sTTTTtttt'], ['h.h.h.h.h.h.h.h.'], crashFirst(8)] },
      A,
      { name: 'C', bars: 4, chords: ['Bm', 'Bm', 'Bm', 'F#'],
        tracks: [
          { voice: 'triangle', vol: 0.17, env: 'hold', notes: bars('B1:16', 'B1:16', 'B1:16', 'F#1:16') },
          { voice: 'pulse12', vol: 0.04, env: 'hold', vib: true, echo: 0.55, notes: bars('F#6:16', 'E6:16', 'D6:16', 'C#6:16') },
        ],
        drums: [['w...............', '................'], ['k.......k.......', 'k.......k.......', 'k.......k.......', 'k...k...s.s.ssss']] },
    ],
  };
})();

// ════════════════════════════ The Vast ════════════════════════════
// C aeolian with a major (G) dominant: tidal, rocking figures; the battle swells in threes like a storm swell.

const VAST: Song = (() => {
  const wave: Arp = { voice: 'pulse25', vol: 0.02, octave: 4, every: 2, order: [0, 1, 2, 3, 2, 1], len: 2, echo: 0.25 };
  const A: Section = {
    name: 'A', bars: 8, chords: ['Cm', 'Ab', 'Eb', 'Bb', 'Cm', 'Ab', 'Fm', 'G'], arp: wave,
    tracks: [
      { voice: 'pulse12', vol: 0.05, env: 'hold', vib: true, echo: 0.4, notes: bars(
        'G5:6 Eb5:2 C5:8', 'Eb5:4 F5:4 G5:4 Ab5:4', 'Bb5:6 G5:2 Eb5:8', 'F5:6 D5:2 Bb4:8',
        'G5:6 Ab5:2 G5:4 Eb5:4', 'C6:8 Ab5:8', 'Ab5:4 G5:4 F5:4 Eb5:4', 'D5:8 B4:8') },
      { voice: 'triangle', vol: 0.16, env: 'hold', notes: bars(sway('C2'), sway('Ab1'), sway('Eb2'), sway('Bb1'), sway('C2'), sway('Ab1'), sway('F1'), sway('G1')) },
    ],
    drums: [['w...............', '................'], ['k.....k.........']],
  };
  return {
    title: 'The Drowned Horizon', bpm: 72,
    intro: { name: 'intro', bars: 2, chords: ['Cm', 'Cm'], arp: wave, tracks: [{ voice: 'triangle', vol: 0.16, env: 'hold', notes: bars(sway('C2'), sway('C2')) }],
      drums: [['w...............', '................']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Fm', 'Fm', 'Cm', 'Cm', 'Ab', 'Bb', 'Cm', 'G'], arp: wave,
        tracks: [
          { voice: 'pulse25', vol: 0.05, env: 'hold', vib: true, echo: 0.4, notes: bars(
            'C5:8 Ab4:4 F4:4', 'G4:4 Ab4:4 C5:8', 'Eb5:8 D5:4 C5:4', 'G4:16', 'Ab4:4 C5:4 Eb5:4 F5:4', 'D5:8 Bb4:8', 'Eb5:6 D5:2 C5:8', 'B4:8 D5:8') },
          { voice: 'pulse12', vol: 0.028, env: 'pluck', echo: 0.5, notes: bars(
            'r:8 F5:4 Ab5:4', 'r:16', 'r:8 G5:4 Eb5:4', 'r:16', 'r:8 Eb5:4 C5:4', 'r:8 F5:4 D5:4', 'r:16', 'r:8 G5:8') },
          { voice: 'triangle', vol: 0.16, env: 'hold', notes: bars(sway('F1'), sway('F1'), sway('C2'), sway('C2'), sway('Ab1'), sway('Bb1'), sway('C2'), sway('G1')) },
        ],
        drums: [['w...............', '................'], ['k.....k.........', 'k.....k.....t...']] },
      withExtra(A, 'A2', { add: [{ voice: 'pulse12', vol: 0.02, env: 'hold', notes: bars('Eb5:16', 'C5:16', 'G4:16', 'F4:16', 'Eb5:16', 'Eb5:16', 'C5:16', 'B4:16') }] }),
    ],
  };
})();

const VAST_BATTLE: Song = (() => {
  const A: Section = {
    name: 'A', bars: 8, chords: ['Cm', 'Cm', 'Ab', 'Bb', 'Cm', 'Cm', 'Fm', 'G'],
    arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 1, 2, 1], len: 1 },
    tracks: [
      { voice: 'square', vol: 0.048, env: 'hold', vib: true, echo: 0.2, notes: bars(
        'C5:3 Eb5:3 G5:3 C6:3 Bb5:4', 'G5:6 Eb5:2 G5:8', 'Ab5:3 G5:3 F5:3 Eb5:3 C5:4', 'D5:6 F5:2 Bb5:8',
        'C6:3 Bb5:3 G5:3 Eb5:3 G5:4', 'C6:8 D6:4 Eb6:4', 'F6:3 Eb6:3 D6:3 C6:3 Ab5:4', 'B5:8 G5:4 D5:4') },
      { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.85, notes: bars(surge('C2'), surge('C2'), surge('Ab1'), surge('Bb1'), surge('C2'), surge('C2'), surge('F1'), surge('G1')) },
    ],
    drums: [['k..s..k..s..k.s.', 'k..s..k..s..k.s.', 'k..s..k..s..k.s.', 'k..s..k..s..ksss'], ['..h..h..h..h..h.'], crashFirst(8)],
  };
  return {
    title: 'The Sea Rises', bpm: 144,
    intro: { name: 'intro', bars: 2, chords: ['Cm', 'Cm'], tracks: [{ voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.85, notes: bars(surge('C2'), surge('C2')) }],
      drums: [['c..t..t..T..t.t.', 't..t..T..T..ssss']] },
    loop: [A,
      { name: 'B', bars: 8, chords: ['Ab', 'Bb', 'Gm', 'Cm', 'Ab', 'Bb', 'G', 'G'],
        arp: { voice: 'pulse12', vol: ARP, octave: 4, every: 1, order: [0, 2, 1, 3], len: 1 },
        tracks: [
          { voice: 'pulse25', vol: LEAD, env: 'hold', vib: true, echo: 0.3, notes: bars(
            'Eb6:8 C6:8', 'D6:8 F6:8', 'G6:6 F6:2 D6:8', 'Eb6:4 D6:4 C6:8', 'C6:4 Eb6:4 Ab6:8', 'G6:4 F6:4 D6:8', 'B5:4 D6:4 G6:8', 'F6:4 D6:4 B5:8') },
          { voice: 'pulse12', vol: HARM, env: 'hold', notes: bars(
            'C6:8 Ab5:8', 'Bb5:8 D6:8', 'D6:6 C6:2 Bb5:8', 'C6:4 Bb5:4 G5:8', 'Ab5:4 C6:4 Eb6:8', 'D6:4 D6:4 Bb5:8', 'G5:4 B5:4 D6:8', 'D6:4 B5:4 G5:8') },
          { voice: 'triangle', vol: 0.18, env: 'hold', gate: 0.85, notes: bars(surge('Ab1'), surge('Bb1'), surge('G1'), surge('C2'), surge('Ab1'), surge('Bb1'), surge('G1'), surge('G1')) },
        ],
        drums: [['k..s..k..s..ks.s', 'k..s..k..s..ks.s', 'k..s..k..s..ks.s', 'k..s..k..s..ks.s', 'k..s..k..s..ks.s', 'k..s..k..s..ks.s', 'k..s..k..s..ks.s', 'k..s..k..sssTTtt'], ['hhhhhhhhhhhhhhhh'], crashFirst(8)] },
      A,
      { name: 'C', bars: 4, chords: ['Cm', 'Cm', 'Ab', 'G'],
        tracks: [
          { voice: 'triangle', vol: 0.17, env: 'hold', notes: bars('C2:16', 'C2:16', 'Ab1:16', 'G1:16') },
          { voice: 'pulse12', vol: 0.04, env: 'hold', vib: true, echo: 0.5, notes: bars('G5:16', 'Ab5:16', 'Eb5:16', 'B4:16') },
        ],
        drums: [['t..t..T..t..T.TT', 't..t..T..t..T.TT', 't..t..T..t..T.TT', 'ssssssssTTTTtttt'], ['w...............', '................']] },
    ],
  };
})();

export type MusicPlace = 'Acropolis' | 'Bloodflats' | 'DarkForest' | 'Peaks' | 'Vast';
export const SONGS = {
  menu: MENU,
  explore: { Acropolis: ACROPOLIS, Bloodflats: BLOODFLATS, DarkForest: DARK_FOREST, Peaks: PEAKS, Vast: VAST } as Record<MusicPlace, Song>,
  battle: { Acropolis: ACROPOLIS_BATTLE, Bloodflats: BLOODFLATS_BATTLE, DarkForest: DARK_FOREST_BATTLE, Peaks: PEAKS_BATTLE, Vast: VAST_BATTLE } as Record<MusicPlace, Song>,
};

/** Everything wrong with a song's notation (an empty list means it's sound). */
export function checkSong(song: Song): string[] {
  const errs: string[] = [];
  for (const sec of [...(song.intro ? [song.intro] : []), ...song.loop]) {
    const where = `${song.title} ${sec.name}`, steps = sec.bars * 16;
    if (sec.bars % sec.chords.length) errs.push(`${where}: ${sec.chords.length} chords don't fit ${sec.bars} bars`);
    for (const ch of sec.chords) { try { chordTones(ch, 4); } catch (e) { errs.push(`${where}: ${(e as Error).message}`); } }
    sec.tracks.forEach((t, k) => {
      try {
        const p = parseLine(t.notes);
        if (!p.length || steps % p.length) errs.push(`${where} track ${k}: ${p.length} steps doesn't divide the section's ${steps}`);
        p.bars.forEach((b, i) => { if (b !== 16) errs.push(`${where} track ${k} bar ${i + 1}: ${b} steps, not 16`); });
        for (const e of p.events) if (e.midi !== null && (e.midi < 28 || e.midi > 96)) errs.push(`${where} track ${k}: note ${e.midi} out of range`);
      } catch (e) { errs.push(`${where} track ${k}: ${(e as Error).message}`); }
    });
    for (const line of sec.drums ?? []) for (const pat of line) {
      if (pat.length !== 16) errs.push(`${where}: drum bar "${pat}" isn't 16 steps`);
      if (/[^kshotTcw.]/.test(pat)) errs.push(`${where}: unknown drum in "${pat}"`);
    }
  }
  return errs;
}
