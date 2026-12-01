// Music: a chiptune sequencer (Web Audio, no files) that plays the songs written in songs.ts.
// Each song plays its intro once, then loops its sections. Voices match the sound effects (pulse waves, a triangle
// bass, an 8-bit noise drum kit), with vibrato on long notes, a tempo-synced echo and crossfades between songs.
//   useMusic('explore', 'Peaks')   // in a component: request a song while it's mounted (the latest request plays)
import { useEffect, useRef } from 'react';
import { isMuted, onSoundChange, sharedAudio } from './sound';
import { SONGS, chordTones, parseLine, type Ev, type MusicPlace, type Section, type Song, type Voice } from './songs';

export type { MusicPlace } from './songs';
export type MusicMood = 'menu' | 'acropolis' | 'explore' | 'battle';

function songFor(mood: MusicMood, place: MusicPlace): Song {
  if (mood === 'menu') return SONGS.menu;
  if (mood === 'battle') return SONGS.battle[place];
  if (mood === 'acropolis') return SONGS.explore.Acropolis;
  return SONGS.explore[place];
}

// ───── compiled songs ─────
interface CTrack { t: Section['tracks'][number]; at: Map<number, Ev>; length: number }
interface CSection { s: Section; steps: number; tracks: CTrack[]; chords: number[][] }
const compiled = new WeakMap<Section, CSection>();
function compile(s: Section): CSection {
  let c = compiled.get(s);
  if (!c) {
    c = {
      s, steps: s.bars * 16,
      tracks: s.tracks.map((t) => { const p = parseLine(t.notes); return { t, length: p.length, at: new Map(p.events.map((e) => [e.at, e])) }; }),
      chords: s.chords.map((ch) => chordTones(ch, s.arp?.octave ?? 4)),
    };
    compiled.set(s, c);
  }
  return c;
}

// ───── playback ─────
type Audio = NonNullable<ReturnType<typeof sharedAudio>>;
type NoteStyle = { voice: Voice; vol: number; env?: 'hold' | 'pluck'; echo?: number; vib?: boolean };
const MUSIC_VOLUME = 0.55;
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
let bus: GainNode | null = null;
interface Playing { key: string; song: Song; parts: Section[]; idx: number; step: number; next: number; gain: GainNode; echo: GainNode }
let playing: Playing | null = null;
let wanted: { key: string; song: Song } | null = null;
let timer: number | null = null;

function ensureBus(a: Audio) {
  if (!bus) {
    bus = a.ctx.createGain();
    bus.gain.value = isMuted() ? 0 : MUSIC_VOLUME;
    bus.connect(a.out);
    onSoundChange(() => { if (bus) bus.gain.setTargetAtTime(isMuted() ? 0 : MUSIC_VOLUME, a.ctx.currentTime, 0.1); });
  }
  return bus;
}
function osc(a: Audio, v: Voice) {
  const o = a.ctx.createOscillator();
  if (v === 'square' || v === 'triangle') o.type = v; else o.setPeriodicWave(a.wave(v));
  return o;
}
/** One note. 'hold' sustains then releases; 'pluck' decays in steps like a hardware envelope. Long notes get vibrato. */
function note(a: Audio, p: Playing, t: number, midi: number, dur: number, tr: NoteStyle) {
  const o = osc(a, tr.voice), g = a.ctx.createGain(), f = hz(midi), vol = tr.vol;
  o.frequency.setValueAtTime(f, t);
  g.gain.setValueAtTime(vol, t);
  if (tr.env === 'pluck') {
    for (let k = 1; k <= 6; k++) g.gain.setValueAtTime(vol * Math.pow(1 - k / 6, 1.3), t + (dur * k) / 6);
  } else {
    g.gain.setValueAtTime(vol * 0.8, t + Math.min(0.06, dur * 0.3));
    g.gain.setValueAtTime(vol * 0.8, t + dur * 0.85);
    g.gain.linearRampToValueAtTime(0, t + dur);
  }
  if (tr.vib && dur > 0.4) {
    const lfo = a.ctx.createOscillator(), depth = a.ctx.createGain();
    lfo.frequency.value = 5.2;
    depth.gain.setValueAtTime(0, t);
    depth.gain.setValueAtTime(0, t + dur * 0.35);
    depth.gain.linearRampToValueAtTime(f * 0.012, t + dur * 0.7);
    lfo.connect(depth).connect(o.frequency);
    lfo.start(t); lfo.stop(t + dur + 0.02);
  }
  o.connect(g).connect(p.gain);
  if (tr.echo) { const s = a.ctx.createGain(); s.gain.value = tr.echo; g.connect(s).connect(p.echo); }
  o.start(t); o.stop(t + dur + 0.02);
}
function noise(a: Audio, dest: AudioNode, t: number, dur: number, vol: number, hold: number, filter?: { type: BiquadFilterType; from: number; to: number }) {
  const len = Math.round(a.ctx.sampleRate * (dur + 0.02)), buf = a.ctx.createBuffer(1, len, a.ctx.sampleRate), d = buf.getChannelData(0);
  let x = 0;
  for (let i = 0; i < len; i++) { if (i % hold === 0) x = Math.random() < 0.5 ? -1 : 1; d[i] = x; }
  const src = a.ctx.createBufferSource(), g = a.ctx.createGain();
  src.buffer = buf;
  let n: AudioNode = src;
  if (filter) {
    const fl = a.ctx.createBiquadFilter();
    fl.type = filter.type; fl.frequency.setValueAtTime(filter.from, t); fl.frequency.exponentialRampToValueAtTime(filter.to, t + dur);
    n = src.connect(fl);
  }
  g.gain.setValueAtTime(vol, t);
  for (let k = 1; k <= 5; k++) g.gain.setValueAtTime(vol * Math.pow(1 - k / 5, 1.5), t + (dur * k) / 5);
  n.connect(g).connect(dest);
  src.start(t); src.stop(t + dur + 0.02);
}
function tom(a: Audio, dest: AudioNode, t: number, from: number, vol: number) {
  const o = a.ctx.createOscillator(), g = a.ctx.createGain();
  o.type = 'triangle';
  [1, 0.8, 0.65, 0.55].forEach((m, k) => o.frequency.setValueAtTime(from * m, t + k * 0.03));
  g.gain.setValueAtTime(vol, t); g.gain.setValueAtTime(vol * 0.6, t + 0.08); g.gain.setValueAtTime(0, t + 0.18);
  o.connect(g).connect(dest); o.start(t); o.stop(t + 0.2);
}
/** The drum kit: k kick · s snare · h hat · o open hat · t/T toms · c crash · w wind/wave swell. */
function drum(a: Audio, p: Playing, t: number, ch: string, barDur: number) {
  const d = p.gain;
  switch (ch) {
    case 'k': tom(a, d, t, 120, 0.32); break;
    case 's': noise(a, d, t, 0.12, 0.09, 3); tom(a, d, t, 210, 0.08); break;
    case 'h': noise(a, d, t, 0.03, 0.03, 1); break;
    case 'o': noise(a, d, t, 0.16, 0.035, 1); break;
    case 't': tom(a, d, t, 150, 0.22); break;
    case 'T': tom(a, d, t, 230, 0.2); break;
    case 'c': noise(a, d, t, 1.1, 0.06, 1, { type: 'highpass', from: 3000, to: 6000 }); break;
    case 'w': noise(a, d, t, barDur, 0.05, 2, { type: 'bandpass', from: 300, to: 1400 }); break;
  }
}
/** Everything that sounds on one 16th-note step of the current section. */
function scheduleStep(a: Audio, p: Playing, t: number) {
  const sec = compile(p.parts[p.idx]), stepDur = 60 / p.song.bpm / 4, s = p.step;
  for (const ct of sec.tracks) {
    const e = ct.at.get(s % ct.length);
    if (e && e.midi !== null) note(a, p, t, e.midi, e.len * stepDur * (ct.t.gate ?? (ct.t.env === 'pluck' ? 1 : 0.95)), ct.t);
  }
  const arp = sec.s.arp;
  if (arp && s % arp.every === 0) {
    const tones = sec.chords[Math.floor(s / 16) % sec.chords.length];
    note(a, p, t, tones[arp.order[Math.floor(s / arp.every) % arp.order.length]], arp.len * stepDur, { voice: arp.voice, vol: arp.vol, env: 'pluck', echo: arp.echo });
  }
  const bar = Math.floor(s / 16), within = s % 16;
  for (const line of sec.s.drums ?? []) {
    const ch = line[bar % line.length][within];
    if (ch && ch !== '.') drum(a, p, t, ch, stepDur * 16);
  }
}
function start(a: Audio, key: string, song: Song, now: number): Playing {
  const gain = a.ctx.createGain();
  gain.gain.setValueAtTime(0, now);
  gain.gain.setTargetAtTime(1, now + 0.1, 0.4);
  gain.connect(ensureBus(a));
  // A dotted-eighth echo, darkened, feeding back a little.
  const echo = a.ctx.createGain(), delay = a.ctx.createDelay(2), fb = a.ctx.createGain(), lp = a.ctx.createBiquadFilter();
  delay.delayTime.value = (60 / song.bpm / 4) * 3; fb.gain.value = 0.32; lp.type = 'lowpass'; lp.frequency.value = 1800;
  echo.connect(delay); delay.connect(lp).connect(fb).connect(delay); lp.connect(gain);
  return { key, song, parts: [...(song.intro ? [song.intro] : []), ...song.loop], idx: 0, step: 0, next: now + 0.12, gain, echo };
}
/** The scheduler: queues the notes that fall in the next moment; swaps songs with a crossfade. */
function tick() {
  const a = sharedAudio();
  if (!a || !wanted) return;
  const now = a.ctx.currentTime;
  if (!playing || playing.key !== wanted.key) {
    if (playing) { const old = playing.gain; old.gain.setTargetAtTime(0, now, 0.35); window.setTimeout(() => old.disconnect(), 2500); }
    playing = start(a, wanted.key, wanted.song, now);
  }
  const p = playing, stepDur = 60 / p.song.bpm / 4;
  if (p.next < now) p.next = now + 0.05; // after a pause (tab in the background), don't try to catch up
  while (p.next < now + 0.2) {
    scheduleStep(a, p, p.next);
    p.next += stepDur;
    if (++p.step >= compile(p.parts[p.idx]).steps) {
      p.step = 0;
      p.idx++;
      if (p.idx >= p.parts.length) p.idx = p.song.intro ? 1 : 0; // the intro plays once
    }
  }
}

// Requests: the most recently mounted component's request plays (a battle over the region it's fought in, etc.).
const requests = new Map<number, { order: number; key: string; song: Song }>();
let nextId = 1, nextOrder = 1;
function refresh() {
  const top = [...requests.values()].sort((x, y) => y.order - x.order)[0];
  wanted = top ? { key: top.key, song: top.song } : null;
  if (wanted && timer === null && typeof window !== 'undefined') timer = window.setInterval(tick, 40);
  if (!wanted && playing) { playing.gain.gain.setTargetAtTime(0, playing.gain.context.currentTime, 0.35); playing = null; }
}
/** Ask for a song while this component is mounted. */
export function useMusic(mood: MusicMood, place: MusicPlace = 'Acropolis') {
  const id = useRef(0);
  if (!id.current) id.current = nextId++;
  useEffect(() => {
    const me = id.current;
    requests.set(me, { order: nextOrder++, key: `${mood}:${place}`, song: songFor(mood, place) });
    refresh();
    return () => { requests.delete(me); refresh(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const r = requests.get(id.current);
    if (r && r.key !== `${mood}:${place}`) { r.key = `${mood}:${place}`; r.song = songFor(mood, place); refresh(); }
  }, [mood, place]);
}

// Dev only: which song and section is playing.
if (import.meta.env?.DEV && typeof window !== 'undefined') {
  (window as unknown as { __music: () => unknown }).__music = () => ({
    wanted: wanted?.key ?? null, playing: playing?.key ?? null, title: playing?.song.title ?? null,
    section: playing ? playing.parts[playing.idx].name : null, step: playing?.step ?? 0,
  });
}
