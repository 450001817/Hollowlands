// Joint rig for the Soul Mage: one front-facing figure per body type, drawn once per layer (body, robe, face, hair),
// cut into parts by geometry and posed by joint angles, so a new pose is data, not new art.
//
// Every layer is a 128×128 image on the same grid. Parts: torso (body and robe skirt, never rotates), head (on the
// neck), and per arm an upper arm (on the shoulder) and a forearm with the hand (on the elbow). The same cut is
// applied to every layer, so any robe or hairstyle drawn on the base poses with it.
//
// Rotation uses the RotSprite idea: each part is enlarged 4× with Scale2x (which rounds diagonals instead of making
// blocks), rotated, then sampled back down pixel by pixel. That keeps lines unbroken where a plain rotation of the
// small sprite would scatter and double its pixels.

export const N = 128;
type P = readonly [number, number];
export interface ArmJoints { shoulder: P; elbow: P; wrist: P; tip: P }
/** Where a body's joints are, on the 128 grid (L is the viewer's left arm). */
export interface Skeleton { neck: P; L: ArmJoints; R: ArmJoints }

export const SKELETONS: Record<'m' | 'f', Skeleton> = {
  m: {
    neck: [64, 33],
    L: { shoulder: [47, 40], elbow: [42, 57], wrist: [39, 74], tip: [41, 85] },
    R: { shoulder: [82, 40], elbow: [85, 57], wrist: [88, 74], tip: [88, 85] },
  },
  f: {
    neck: [64, 33],
    L: { shoulder: [47, 40], elbow: [42, 57], wrist: [39, 74], tip: [41, 85] },
    R: { shoulder: [82, 40], elbow: [85, 57], wrist: [88, 74], tip: [88, 85] },
  },
};
/** Arms run between these rows; below, the figure is all robe and feet. Rows above the neck joint are the head. */
const ARM_TOP = 34, ARM_BOTTOM = 90;
/** The torso keeps a rounded shoulder this big around each shoulder joint; the upper arm turns beneath it. */
const SHOULDER_CAP = 5;
/** Pixels this close to an elbow are in both arm parts, so a bent elbow shows no gap. */
const ELBOW_OVERLAP = 3;
/** How far (px) an arm's pixels may lie from its bones: sleeve and arm, then hand. Keeps thighs and hems off the arm. */
const ARM_REACH = 7, HAND_REACH = 7.5;

export type Side = 'L' | 'R';
export type PartId = 'torso' | 'head' | 'Lupper' | 'Lfore' | 'Rupper' | 'Rfore';
/** Draw order: upper arms tuck under the torso's shoulders, forearms (and hands) come in front of everything. */
const ORDER: PartId[] = ['Lupper', 'Rupper', 'torso', 'head', 'Lfore', 'Rfore'];

/**
 * A pose. Angles in degrees. Shoulders and elbows: positive swings the arm outward, away from the body, on both sides
 * (the right side is mirrored). Head: positive tilts it toward the viewer's right.
 */
export interface Pose {
  dx: number; dy: number; // whole body
  head: number; headDy: number;
  L: { s: number; e: number }; R: { s: number; e: number };
}
export const POSES = {
  idle: { dx: 0, dy: 0, head: 0, headDy: 0, L: { s: 4, e: -4 }, R: { s: 4, e: -4 } },
  cast: { dx: 0, dy: -1, head: 0, headDy: 0, L: { s: 118, e: 22 }, R: { s: 118, e: 22 } },
  point: { dx: 0, dy: 0, head: 4, headDy: 0, L: { s: 6, e: -10 }, R: { s: 84, e: 6 } },
  hit: { dx: -2, dy: 1, head: -12, headDy: 1, L: { s: 38, e: 30 }, R: { s: 26, e: 40 } },
  victory: { dx: 0, dy: -2, head: 6, headDy: -1, L: { s: 10, e: -50 }, R: { s: 165, e: -18 } },
  defeat: { dx: 0, dy: 3, head: -6, headDy: 3, L: { s: -4, e: 2 }, R: { s: -4, e: 2 } },
} satisfies Record<string, Pose>;
export type PoseName = keyof typeof POSES;

/** Each part twice: at 1× and enlarged 4× with Scale2x for rotation. */
export type Parts = Record<PartId, { small: HTMLCanvasElement; big: HTMLCanvasElement }>;

/** Cut layers (already painted, on the 128 grid) into parts. The arm/torso split follows the gap between them. */
export function cutParts(datas: ImageData[], sk: Skeleton): Parts {
  // Union silhouette, to find for every row where each arm ends and the torso begins.
  const solid = (x: number, y: number) => datas.some((d) => d.data[(y * N + x) * 4 + 3] > 40);
  const split: Record<Side, number[]> = { L: [], R: [] };
  let lastL = sk.L.shoulder[0] + 3, lastR = sk.R.shoulder[0] - 3;
  const mid = sk.neck[0];
  for (let y = 0; y < N; y++) {
    // From the body's middle outward, the torso's edge; everything past it is arm (a curled finger, split from the
    // palm by a gap, stays with the hand). Where the arm touches the torso the edge jumps outward: keep the row above's.
    // (Below a short robe the middle can be the gap between the legs: step over it to the leg first.)
    let e = mid; while (e > mid - 10 && !solid(e, y)) e--;
    while (e > 0 && solid(e - 1, y)) e--;
    if (y > ARM_TOP + 6 && e >= lastL - 4) lastL = e;
    split.L[y] = lastL;
    e = mid; while (e < mid + 10 && !solid(e, y)) e++;
    while (e < N - 1 && solid(e + 1, y)) e++;
    if (y > ARM_TOP + 6 && e <= lastR + 4) lastR = e;
    split.R[y] = lastR;
  }
  /** Distance from a point to a bone (segment a–b). */
  const toBone = (x: number, y: number, a: P, b: P) => {
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / (vx * vx + vy * vy)));
    return Math.hypot(x - a[0] - t * vx, y - a[1] - t * vy);
  };
  const reach = (j: ArmJoints, x: number, y: number) =>
    toBone(x, y, j.shoulder, j.elbow) <= ARM_REACH || toBone(x, y, j.elbow, j.wrist) <= ARM_REACH || toBone(x, y, j.wrist, j.tip) <= HAND_REACH;
  // Past the torso's edge and near the arm's bones (a notch in a hem can move the edge in; the bones keep the leg out).
  const arm = (side: Side, x: number, y: number) =>
    y >= ARM_TOP && y <= ARM_BOTTOM && (side === 'L' ? x < split.L[y] : x > split.R[y]) && reach(sk[side], x, y);
  const fore = (j: ArmJoints, x: number, y: number) => {
    const ax = j.wrist[0] - j.shoulder[0], ay = j.wrist[1] - j.shoulder[1];
    return (x - j.elbow[0]) * ax + (y - j.elbow[1]) * ay > 0;
  };
  const near = (p: P, x: number, y: number, r: number) => Math.hypot(x - p[0], y - p[1]) <= r;
  /** Which parts a pixel is drawn in (more than one near a joint). */
  const partsOf = (x: number, y: number): PartId[] => {
    if (y < sk.neck[1]) return ['head'];
    for (const side of ['L', 'R'] as Side[]) {
      if (!arm(side, x, y)) continue;
      const j = sk[side];
      if (fore(j, x, y)) return [`${side}fore`];
      const out: PartId[] = [`${side}upper`];
      if (near(j.elbow, x, y, ELBOW_OVERLAP)) out.push(`${side}fore`);
      if (near(j.shoulder, x, y, SHOULDER_CAP)) out.push('torso');
      return out;
    }
    return ['torso'];
  };
  const pdata = {} as Record<PartId, ImageData>;
  for (const id of ORDER) pdata[id] = new ImageData(N, N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4;
    let ids: PartId[] | null = null;
    for (const d of datas) {
      if (d.data[i + 3] <= 40) continue;
      ids ??= partsOf(x, y);
      for (const id of ids) { const t = pdata[id].data; t[i] = d.data[i]; t[i + 1] = d.data[i + 1]; t[i + 2] = d.data[i + 2]; t[i + 3] = 255; }
    }
  }
  const parts = {} as Parts;
  for (const id of ORDER) parts[id] = { small: toCanvas(pdata[id]), big: toCanvas(scale2x(scale2x(pdata[id]))) };
  return parts;
}

function toCanvas(d: ImageData) {
  const c = document.createElement('canvas'); c.width = d.width; c.height = d.height;
  c.getContext('2d')!.putImageData(d, 0, 0);
  return c;
}

/** Scale2x (EPX): doubles an image, continuing diagonal edges instead of turning them into blocks. */
export function scale2x(src: ImageData): ImageData {
  const w = src.width, h = src.height, s = src.data, out = new ImageData(w * 2, h * 2), o = out.data;
  const at = (x: number, y: number) => (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))) * 4;
  const same = (a: number, b: number) => s[a] === s[b] && s[a + 1] === s[b + 1] && s[a + 2] === s[b + 2] && s[a + 3] === s[b + 3];
  const put = (x: number, y: number, from: number) => { const k = (y * w * 2 + x) * 4; o[k] = s[from]; o[k + 1] = s[from + 1]; o[k + 2] = s[from + 2]; o[k + 3] = s[from + 3]; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const P0 = at(x, y), A = at(x, y - 1), B = at(x + 1, y), C = at(x - 1, y), D = at(x, y + 1);
    put(2 * x, 2 * y, same(C, A) && !same(C, D) && !same(A, B) ? A : P0);
    put(2 * x + 1, 2 * y, same(A, B) && !same(A, C) && !same(B, D) ? B : P0);
    put(2 * x, 2 * y + 1, same(D, C) && !same(D, B) && !same(C, A) ? C : P0);
    put(2 * x + 1, 2 * y + 1, same(B, D) && !same(B, A) && !same(D, C) ? D : P0);
  }
  return out;
}

/** Output canvas: the 128 grid plus room for raised arms and recoil. */
export const OUT_W = 160, OUT_H = 152, OX = 16, OY = 20;

/**
 * Draw the figure in a pose onto an OUT_W×OUT_H canvas: parts rotated about their joints and pixels kept hard.
 * With `outlineCol`, one outline goes around the whole figure (hiding the seams between parts).
 */
export function drawPose(ctx: CanvasRenderingContext2D, parts: Parts, sk: Skeleton, p: Pose, outlineCol: number[] | null = [14, 10, 20]) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, OUT_W, OUT_H);
  ctx.imageSmoothingEnabled = false;
  const body = new DOMMatrix().translate(OX + Math.round(p.dx), OY + Math.round(p.dy));
  /** Rotate (whole degrees) about a joint; DOMMatrix.rotate takes degrees, clockwise on screen. */
  const about = (m: DOMMatrix, [x, y]: P, deg: number) => m.translate(x, y).rotate(Math.round(deg)).translate(-x, -y);
  const m = {} as Record<PartId, DOMMatrix>;
  m.torso = body;
  m.head = about(body.translate(0, Math.round(p.headDy)), sk.neck, p.head);
  for (const side of ['L', 'R'] as Side[]) {
    const j = sk[side], sign = side === 'L' ? 1 : -1, a = p[side];
    m[`${side}upper`] = about(body, j.shoulder, sign * a.s);
    m[`${side}fore`] = about(m[`${side}upper`], j.elbow, sign * a.e);
  }
  for (const id of ORDER) {
    ctx.setTransform(m[id]);
    // Unrotated parts are drawn as they are; rotated ones from the 4× copy, sampled back to one pixel each.
    if (m[id].b === 0 && m[id].c === 0) ctx.drawImage(parts[id].small, 0, 0);
    else ctx.drawImage(parts[id].big, 0, 0, N, N);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const d = ctx.getImageData(0, 0, OUT_W, OUT_H);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] >= 110 ? 255 : 0;
  if (outlineCol) outline(d, outlineCol, 255);
  ctx.putImageData(d, 0, 0);
}

/** A bold outline: every empty pixel touching the figure (including diagonally) is filled with `col`. */
export function outline(d: ImageData, col: number[], alpha: number) {
  const w = d.width, h = d.height;
  const a = new Uint8Array(w * h);
  for (let q = 0; q < a.length; q++) a[q] = d.data[q * 4 + 3] > 40 ? 1 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = y * w + x;
    if (a[q]) continue;
    let hit = false;
    for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && a[ny * w + nx]) { hit = true; break; }
    }
    if (hit) { d.data[q * 4] = col[0]; d.data[q * 4 + 1] = col[1]; d.data[q * 4 + 2] = col[2]; d.data[q * 4 + 3] = alpha; }
  }
}

/** Blend two poses (t 0..1). */
export function mix(a: Pose, b: Pose, t: number): Pose {
  const l = (x: number, y: number) => x + (y - x) * t;
  return {
    dx: l(a.dx, b.dx), dy: l(a.dy, b.dy), head: l(a.head, b.head), headDy: l(a.headDy, b.headDy),
    L: { s: l(a.L.s, b.L.s), e: l(a.L.e, b.L.e) }, R: { s: l(a.R.s, b.R.s), e: l(a.R.e, b.R.e) },
  };
}

/**
 * A pose that moves: blends toward a target, breathes at rest, and drops back to idle after a short reaction.
 * Steps at ~12 updates a second so motion reads as pixel animation rather than smooth tweening.
 */
export class Animator {
  private from: Pose = POSES.idle;
  private to: Pose = POSES.idle;
  private t0 = 0;
  private back = 0;
  /**
   * Play a pose. Reactions (hit, cast, point) return to idle on their own; victory and defeat stay unless `holdMs`
   * says how long to hold them (0: stay).
   */
  play(name: PoseName, holdMs?: number, now = performance.now()) {
    this.from = this.at(now, false); this.to = POSES[name]; this.t0 = now;
    const hold = holdMs ?? (name === 'idle' || name === 'victory' || name === 'defeat' ? 0 : name === 'hit' ? 650 : 1400);
    this.back = hold ? now + hold : 0;
  }
  at(now = performance.now(), breathe = true): Pose {
    if (this.back && now > this.back) { this.back = 0; this.from = this.at(now, false); this.to = POSES.idle; this.t0 = now; }
    const raw = Math.min(1, (now - this.t0) / 220);
    const p = mix(this.from, this.to, Math.round((1 - (1 - raw) ** 3) * 6) / 6);
    if (!breathe) return p;
    // Breathing: the figure rises a pixel and the arms ease out a little, every 1.6 s.
    const b = Math.floor(now / 800) % 2;
    return { ...p, dy: p.dy - b, L: { ...p.L, s: p.L.s + b * 2 }, R: { ...p.R, s: p.R.s + b * 2 } };
  }
}
