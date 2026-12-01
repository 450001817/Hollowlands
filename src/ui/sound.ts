// Sound effects: chiptune with a grim-dark tone, synthesised live with the Web Audio API (no audio files).
// The voices of an old sound chip: pulse waves (12.5%, 25%, 50%), a triangle bass and a crunchy 8-bit noise channel.
// Pitch moves in steps (arpeggios and stepped slides, never smooth glides), everything sits in a minor key with
// low registers, and losses and deaths lean on minor seconds and tritones. A short dark echo stands in for a hall.
//   import { sfx } from './sound';  sfx('cast');
// Sound starts on the first click or key press (browsers require a user gesture) and can be muted (saved).

export type Sfx =
  | 'click' | 'hover' | 'cardHover' | 'select' | 'summon' | 'move' | 'cast' | 'battle' | 'clash' | 'hit' | 'death'
  | 'drown' | 'powerUp' | 'powerDown' | 'flash' | 'turn' | 'breach' | 'victory' | 'defeat' | 'draw'
  | 'bind' | 'gain' | 'loss' | 'packCharge' | 'packTear' | 'cardFlip' | 'rare' | 'newCard'
  | 'orbZoom' | 'kindle' | 'recall' | 'travel' | 'error';

const KEY = 'hollowlands.sound.v1';
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let echo: GainNode | null = null;
/** The shared output (after the compressor): the music joins here too. */
let out: AudioNode | null = null;
const waves: Partial<Record<Voice, PeriodicWave>> = {};
let muted = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}').muted === true; } catch { return false; } })();
const listeners = new Set<() => void>();
const last = new Map<Sfx, number>();

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  try { localStorage.setItem(KEY, JSON.stringify({ muted })); } catch { /* storage unavailable */ }
  if (master) master.gain.value = muted ? 0 : VOLUME;
  for (const f of listeners) f();
}
export const onSoundChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** Overall level: kept low, so the sounds sit under the game rather than on top of it. */
const VOLUME = 0.28;
/** A pulse wave of the given duty cycle (0.125, 0.25, 0.5), built from its harmonics. */
function pulseWave(c: AudioContext, duty: number) {
  const n = 64, re = new Float32Array(n), im = new Float32Array(n);
  for (let k = 1; k < n; k++) im[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
  return c.createPeriodicWave(re, im);
}
function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : VOLUME;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    out = comp;
    // A short, dark echo (the chip-era stand-in for reverb).
    echo = ctx.createGain();
    echo.gain.value = 0.24;
    const delay = ctx.createDelay(1), fb = ctx.createGain(), lp = ctx.createBiquadFilter();
    delay.delayTime.value = 0.16; fb.gain.value = 0.38; lp.type = 'lowpass'; lp.frequency.value = 1300;
    echo.connect(delay); delay.connect(lp).connect(fb).connect(delay); lp.connect(master);
    waves.pulse12 = pulseWave(ctx, 0.125); waves.pulse25 = pulseWave(ctx, 0.25);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
// Browsers only allow sound after a gesture: unlock on the first one.
if (typeof window !== 'undefined') {
  const unlock = () => { audio(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

// ───── chip voices ─────
type Voice = 'square' | 'pulse25' | 'pulse12' | 'triangle';
/** A note: a chip voice with a stepped volume envelope (it decays in small steps, like a hardware envelope). */
function note(c: AudioContext, t: number, freq: number, dur: number, voice: Voice = 'square', vol = 0.12, opts: { echo?: number; steps?: number[] } = {}) {
  const o = c.createOscillator(), g = c.createGain();
  if (voice === 'square' || voice === 'triangle') o.type = voice; else o.setPeriodicWave(waves[voice]!);
  // Pitch: a fixed note, or a stepped slide/arpeggio through `steps` (frequency multipliers) across the note.
  o.frequency.setValueAtTime(freq, t);
  if (opts.steps) opts.steps.forEach((m, k) => o.frequency.setValueAtTime(freq * m, t + (dur * (k + 1)) / (opts.steps!.length + 1)));
  const STEPS = 6; // stepped decay
  g.gain.setValueAtTime(vol, t);
  for (let k = 1; k <= STEPS; k++) g.gain.setValueAtTime(vol * Math.pow(1 - k / STEPS, 1.4), t + (dur * k) / STEPS);
  o.connect(g).connect(master!);
  if (opts.echo) { const s = c.createGain(); s.gain.value = opts.echo; g.connect(s).connect(echo!); }
  o.start(t); o.stop(t + dur + 0.02);
}
/** A rapid arpeggio: the chip trick for a chord, notes cycled every `rate` seconds. */
function arp(c: AudioContext, t: number, freqs: number[], dur: number, voice: Voice = 'pulse25', vol = 0.09, rate = 0.035, echoAmt = 0.4) {
  const o = c.createOscillator(), g = c.createGain();
  if (voice === 'square' || voice === 'triangle') o.type = voice; else o.setPeriodicWave(waves[voice]!);
  for (let k = 0, at = t; at < t + dur; k++, at += rate) o.frequency.setValueAtTime(freqs[k % freqs.length], at);
  g.gain.setValueAtTime(vol, t);
  for (let k = 1; k <= 6; k++) g.gain.setValueAtTime(vol * Math.pow(1 - k / 6, 1.2), t + (dur * k) / 6);
  o.connect(g).connect(master!);
  if (echoAmt) { const s = c.createGain(); s.gain.value = echoAmt; g.connect(s).connect(echo!); }
  o.start(t); o.stop(t + dur + 0.02);
}
/** The noise channel: sample-and-hold noise, crunchier as `hold` (samples per value) grows; stepped decay. */
function crunch(c: AudioContext, t: number, dur: number, vol = 0.18, hold = 4, opts: { to?: number; echo?: number; lowpass?: number } = {}) {
  const len = Math.round(c.sampleRate * (dur + 0.03)), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
  let v = 0;
  for (let i = 0; i < len; i++) {
    // `to`: the hold changes over the sound (a sweep of the noise's pitch).
    const h = Math.max(1, Math.round(opts.to ? hold + (opts.to - hold) * (i / len) : hold));
    if (i % h === 0) v = Math.random() < 0.5 ? -1 : 1;
    d[i] = v;
  }
  const src = c.createBufferSource(), g = c.createGain();
  src.buffer = buf;
  g.gain.setValueAtTime(vol, t);
  for (let k = 1; k <= 5; k++) g.gain.setValueAtTime(vol * Math.pow(1 - k / 5, 1.3), t + (dur * k) / 5);
  let node: AudioNode = src.connect(g);
  if (opts.lowpass) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = opts.lowpass; node = g.connect(f); }
  node.connect(master!);
  if (opts.echo) { const s = c.createGain(); s.gain.value = opts.echo; node.connect(s).connect(echo!); }
  src.start(t); src.stop(t + dur + 0.03);
}

// A dark palette: A minor / D aeolian, with the minor second (Bb) and tritone (Eb) for dread.
const N = { A1: 55, D2: 73.4, E2: 82.4, A2: 110, Bb2: 116.5, C3: 130.8, D3: 146.8, Eb3: 155.6, E3: 164.8, F3: 174.6, G3: 196, A3: 220, Bb3: 233.1, C4: 261.6, D4: 293.7, Eb4: 311.1, E4: 329.6, F4: 349.2, G4: 392, A4: 440, C5: 523.3, D5: 587.3, E5: 659.3, A5: 880 };

/** Minimum time between repeats of the same sound (ms), so bursts of events don't pile up. */
const GAP: Partial<Record<Sfx, number>> = { hover: 60, cardHover: 70, click: 40, hit: 50, powerUp: 90, powerDown: 90, move: 60, cardFlip: 80 };

const PLAY: Record<Sfx, (c: AudioContext, t: number) => void> = {
  // UI: short, dry blips.
  click: (c, t) => note(c, t, N.A3, 0.035, 'pulse12', 0.035),
  hover: (c, t) => note(c, t, N.E4, 0.022, 'pulse12', 0.014),
  cardHover: (c, t) => crunch(c, t, 0.025, 0.018, 3, { lowpass: 1800 }),
  select: (c, t) => note(c, t, N.E3, 0.09, 'pulse25', 0.05, { steps: [1.5] }),
  error: (c, t) => { note(c, t, N.Bb2, 0.08, 'square', 0.08); note(c, t + 0.09, N.A2, 0.12, 'square', 0.08); },
  // The board
  summon: (c, t) => { // a soul rising into a body: stepped climb on the low pulse, a thud, a dark chord
    note(c, t, N.A2, 0.22, 'pulse25', 0.1, { steps: [1.19, 1.5, 2] });
    note(c, t + 0.2, N.A1, 0.18, 'triangle', 0.35);
    crunch(c, t + 0.2, 0.06, 0.12, 8);
    arp(c, t + 0.24, [N.A3, N.C4, N.E4], 0.3, 'pulse12', 0.05);
  },
  move: (c, t) => { note(c, t, N.D2, 0.06, 'triangle', 0.3); crunch(c, t, 0.04, 0.07, 10); },
  cast: (c, t) => { // a spell: a rising stepped run into a shimmering minor arpeggio
    note(c, t, N.A3, 0.18, 'pulse12', 0.08, { steps: [1.19, 1.5, 1.78, 2] });
    arp(c, t + 0.17, [N.A3, N.C4, N.E4, N.C4], 0.42, 'pulse25', 0.06, 0.03, 0.55);
    crunch(c, t, 0.18, 0.04, 2, { to: 1 });
  },
  battle: (c, t) => { // a war drum and a low tritone horn
    note(c, t, N.A1, 0.25, 'triangle', 0.45, { steps: [0.84, 0.75] });
    crunch(c, t, 0.12, 0.16, 12);
    note(c, t + 0.1, N.D3, 0.45, 'square', 0.06, { echo: 0.4 });
    note(c, t + 0.1, N.Eb3 * 1.414, 0.45, 'pulse25', 0.04, { echo: 0.4 }); // the tritone: dread
  },
  clash: (c, t) => { // a heavy hit
    note(c, t, N.E2, 0.22, 'triangle', 0.45, { steps: [0.75, 0.6] });
    crunch(c, t, 0.14, 0.24, 3, { to: 14 });
  },
  hit: (c, t) => { crunch(c, t, 0.07, 0.16, 5); note(c, t, N.E3, 0.06, 'square', 0.05, { steps: [0.75] }); },
  death: (c, t) => { // shattering, then a falling minor-second wail
    crunch(c, t, 0.22, 0.2, 1, { to: 6, echo: 0.3 });
    note(c, t + 0.05, N.E4, 0.5, 'pulse25', 0.07, { steps: [0.944, 0.84, 0.75, 0.63, 0.5], echo: 0.45 });
  },
  drown: (c, t) => { // bubbles and a slow stepped sink
    for (let k = 0; k < 5; k++) note(c, t + k * 0.07, N.C5 + k * 40, 0.04, 'pulse12', 0.05);
    note(c, t + 0.1, N.A3, 0.7, 'triangle', 0.25, { steps: [0.89, 0.75, 0.63, 0.5, 0.42] });
  },
  powerUp: (c, t) => note(c, t, N.A4, 0.12, 'pulse25', 0.06, { steps: [1.19, 1.5] }),
  powerDown: (c, t) => note(c, t, N.E4, 0.14, 'pulse25', 0.06, { steps: [0.84, 0.67] }),
  flash: (c, t) => arp(c, t, [N.A3, N.E4], 0.35, 'pulse12', 0.05, 0.05, 0.5),
  turn: (c, t) => { note(c, t, N.D3, 0.14, 'pulse25', 0.06, { echo: 0.5 }); note(c, t + 0.15, N.A3, 0.24, 'pulse25', 0.05, { echo: 0.5 }); },
  breach: (c, t) => { // crossing into the Kill Zone: a huge boom and a tolling minor fanfare
    note(c, t, N.A1, 0.7, 'triangle', 0.55, { steps: [0.84, 0.75, 0.67] });
    crunch(c, t, 0.45, 0.25, 2, { to: 20, echo: 0.4 });
    arp(c, t + 0.15, [N.A2, N.C3, N.E3, N.Bb3], 0.9, 'pulse25', 0.07, 0.07, 0.6);
  },
  victory: (c, t) => { // a short, triumphant but sombre minor fanfare
    [N.A2, N.C3, N.E3, N.A3].forEach((f, k) => note(c, t + k * 0.18, f, k === 3 ? 0.9 : 0.18, 'pulse25', 0.07, { echo: 0.45 }));
    note(c, t, N.A1, 1.3, 'triangle', 0.28, { steps: [1, 1.19, 1.5] });
  },
  defeat: (c, t) => { // a falling dirge ending on a tritone
    [N.E4, N.D4, N.C4, N.Bb3].forEach((f, k) => note(c, t + k * 0.22, f, 0.24, 'square', 0.07, { echo: 0.45 }));
    note(c, t + 0.9, N.A2, 1.0, 'triangle', 0.3);
    note(c, t + 0.9, N.Eb3, 1.0, 'pulse12', 0.05, { echo: 0.5 });
  },
  draw: (c, t) => { note(c, t, N.D4, 0.4, 'pulse25', 0.07, { echo: 0.5 }); note(c, t + 0.25, N.A3, 0.6, 'pulse25', 0.06, { echo: 0.5 }); },
  // The run
  bind: (c, t) => { // a chain clinking shut on a soul
    for (let k = 0; k < 3; k++) crunch(c, t + k * 0.06, 0.04, 0.12, 1, { lowpass: 6000 });
    arp(c, t + 0.2, [N.E3, N.A3, N.C4], 0.4, 'pulse25', 0.05);
  },
  gain: (c, t) => note(c, t, N.E4, 0.22, 'pulse25', 0.045, { steps: [1.19, 1.33], echo: 0.4 }),
  loss: (c, t) => note(c, t, N.E3, 0.36, 'square', 0.07, { steps: [0.944, 0.84, 0.707] }),
  travel: (c, t) => { note(c, t, N.D3, 0.18, 'triangle', 0.25, { steps: [1.12, 1.33] }); crunch(c, t, 0.14, 0.05, 6, { to: 2 }); },
  recall: (c, t) => { // the soul pulled home: a long stepped rise and a tolling chord
    note(c, t, N.A2, 0.8, 'pulse12', 0.07, { steps: [1.19, 1.33, 1.5, 1.78, 2], echo: 0.5 });
    arp(c, t + 0.8, [N.A2, N.E3, N.A3], 0.9, 'pulse25', 0.05, 0.09, 0.6);
  },
  // Prize packs
  packCharge: (c, t) => { // a rising, trembling build
    note(c, t, N.A2, 1.0, 'pulse12', 0.07, { steps: [1.06, 1.12, 1.19, 1.26, 1.33, 1.41, 1.5, 1.59, 1.68] });
    crunch(c, t, 1.0, 0.05, 12, { to: 2 });
  },
  packTear: (c, t) => { // a crunchy rip, then light
    crunch(c, t, 0.16, 0.24, 1, { to: 4 });
    arp(c, t + 0.12, [N.A3, N.C4, N.E4, N.A4], 0.6, 'pulse25', 0.055, 0.045, 0.6);
  },
  cardFlip: (c, t) => crunch(c, t, 0.05, 0.12, 3, { to: 8 }),
  rare: (c, t) => { // a golden fanfare
    [N.A3, N.C4, N.E4, N.A4].forEach((f, k) => note(c, t + k * 0.1, f, k === 3 ? 0.8 : 0.13, 'pulse25', 0.065, { echo: 0.5 }));
    arp(c, t + 0.4, [N.A4, N.E4], 0.5, 'pulse12', 0.03, 0.06, 0.5);
  },
  newCard: (c, t) => note(c, t, N.E4, 0.16, 'pulse12', 0.045, { steps: [1.33], echo: 0.4 }),
  // The front
  orbZoom: (c, t) => { // rushing into the orb: a long stepped climb that bursts into a chord
    note(c, t, N.A2, 0.9, 'pulse25', 0.08, { steps: [1.12, 1.19, 1.33, 1.5, 1.78, 2, 2.38, 2.67, 3, 4] });
    crunch(c, t, 0.9, 0.08, 16, { to: 1 });
    arp(c, t + 0.92, [N.A3, N.C4, N.E4], 0.9, 'pulse25', 0.065, 0.06, 0.6);
  },
  kindle: (c, t) => { // the soul fire catching: a crackle and a low flicker
    crunch(c, t, 0.4, 0.1, 3, { to: 1, lowpass: 3000 });
    note(c, t + 0.05, N.D3, 0.5, 'pulse12', 0.05, { steps: [1.06, 1, 1.06, 1], echo: 0.4 });
  },
};

/** Play a sound effect (does nothing while muted or before the first user gesture). */
export function sfx(name: Sfx) {
  if (muted) return;
  const c = audio();
  if (!c || !master || c.state !== 'running') return;
  const now = performance.now(), gap = GAP[name] ?? 30;
  if (now - (last.get(name) ?? -1e9) < gap) return;
  last.set(name, now);
  try { PLAY[name](c, c.currentTime + 0.005); } catch { /* never let a sound break the game */ }
}

// Dev only: play every sound once and report any that throw (sfx() itself swallows errors so a sound never breaks the game).
if (import.meta.env?.DEV && typeof window !== 'undefined') {
  (window as unknown as { __sfxCheck: () => string[] }).__sfxCheck = () => {
    const c = audio();
    if (!c || !master) return ['no audio context'];
    return (Object.keys(PLAY) as Sfx[]).flatMap((n, k) => { try { PLAY[n](c, c.currentTime + 0.05 + k * 0.02); return []; } catch (e) { return [`${n}: ${(e as Error).message}`]; } });
  };
}

/** The running audio context and its shared output, for the music (null until the first user gesture). */
export function sharedAudio(): { ctx: AudioContext; out: AudioNode; wave: (v: 'pulse12' | 'pulse25') => PeriodicWave } | null {
  const c = audio();
  if (!c || !out || c.state !== 'running') return null;
  return { ctx: c, out, wave: (v) => waves[v]! };
}
