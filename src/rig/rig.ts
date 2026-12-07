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
    L: { shoulder: [49, 40], elbow: [42, 57], wrist: [39, 72], tip: [41, 85] },
    R: { shoulder: [78, 40], elbow: [85, 57], wrist: [88, 72], tip: [88, 85] },
  },
  f: {
    neck: [64, 33],
    L: { shoulder: [49, 40], elbow: [42, 57], wrist: [39, 72], tip: [41, 85] },
    R: { shoulder: [78, 40], elbow: [85, 57], wrist: [88, 72], tip: [88, 85] },
  },
};
/** Arms run between these rows; below, the figure is all robe and feet. Rows above the neck joint are the head. */
const ARM_TOP = 34, ARM_BOTTOM = 90;
/**
 * Ball joints. Every pixel this close to a hinge is in both parts that meet there, and each part turns about the
 * ball's centre, so between them the ball is always covered: no gap opens at any angle. The radius is the limb's
 * half-width plus its outline. At the shoulder the torso draws over the arm's ball (the arm turns under the shoulder).
 */
const SHOULDER_BALL = 6, ELBOW_BALL = 5, WRIST_BALL = 4;
/** How far (px) an arm's pixels may lie from its bones: sleeve and arm, then hand. Keeps thighs and hems off the arm. */
const ARM_REACH = 7, HAND_REACH = 7.5;
/** On the outer side (away from the body, where no thigh is) a hand may spread further: open fingers. */
const HAND_REACH_OUT = 13;

export type Side = 'L' | 'R';
export type PartId = 'torso' | 'head' | 'Lupper' | 'Lcap' | 'Lfore' | 'Lhand' | 'Rupper' | 'Rcap' | 'Rfore' | 'Rhand';
/**
 * Draw order: upper arms tuck under the torso's shoulders; the shoulder caps cover the seam; forearms and hands come
 * in front of everything.
 */
const ORDER: PartId[] = ['Lupper', 'Rupper', 'torso', 'Lcap', 'Rcap', 'head', 'Lfore', 'Rfore', 'Lhand', 'Rhand'];
/**
 * The shoulder cap: the round of the shoulder (the ball, and the arm's top just past it), drawn over the seam and
 * turned half as far as the arm. Between the torso's line (not turned) and the arm's (turned all the way) it makes a
 * curve, so a raised arm grows out of a rounded shoulder instead of meeting the torso at a corner.
 */
const CAP_R = 6.5;
/**
 * How far the cap turns for a shoulder angle: half the arm's, so it bridges torso and arm; past 100° it catches up
 * with the arm (at full raise half a turn would leave it pointing out sideways as a lump), lying along it by 150°.
 */
const capTurn = (s: number) => {
  const a = Math.abs(s), sign = Math.sign(s);
  return sign * (a <= 100 ? a / 2 : Math.min(a, 50 + (a - 100) * 2));
};
/** Hand shapes a pose can use: the hand as drawn, or one of the alternative hands in the kit. */
export type HandFrame = 'rest' | 'open' | 'fist' | 'point';
export const HAND_FRAMES: HandFrame[] = ['rest', 'open', 'fist', 'point'];

/**
 * A pose. Angles in degrees. Shoulders, elbows and wrists: positive swings outward, away from the body, on both sides
 * (the right side is mirrored). Head: positive tilts it toward the viewer's right. h: which hand frame is shown.
 */
export interface Arm { s: number; e: number; w: number; h: HandFrame }
export interface Pose {
  dx: number; dy: number; // whole body
  head: number; headDy: number;
  L: Arm; R: Arm;
}
const arm = (s: number, e: number, w = 0, h: HandFrame = 'rest'): Arm => ({ s, e, w, h });
export const POSES = {
  idle: { dx: 0, dy: 0, head: 0, headDy: 0, L: arm(4, -4), R: arm(4, -4) },
  // Both arms up, elbows soft, palms open to the sky.
  cast: { dx: 0, dy: -1, head: 0, headDy: -1, L: arm(128, 14, -12, 'open'), R: arm(128, 14, -12, 'open') },
  // The right arm straight out, finger along it; the left hangs loose.
  point: { dx: 1, dy: 0, head: 5, headDy: 0, L: arm(2, -6, 4), R: arm(86, 4, 0, 'point') },
  // Recoil: arms thrown up and out, hands open, head knocked back.
  hit: { dx: -2, dy: 1, head: -12, headDy: 1, L: arm(42, 34, 18, 'open'), R: arm(30, 44, 22, 'open') },
  // A fist raised high; the other hand on the hip.
  victory: { dx: 0, dy: -2, head: 6, headDy: -1, L: arm(12, -58, -20, 'fist'), R: arm(160, -12, -8, 'fist') },
  // Slumped: shoulders in, hands limp.
  defeat: { dx: 0, dy: 3, head: -8, headDy: 3, L: arm(-3, 4, 10), R: arm(-3, 4, 10) },
} satisfies Record<string, Pose>;
export type PoseName = keyof typeof POSES;

/** Each part twice: at 1× and enlarged 4× with Scale2x for rotation. Hands once per frame. */
export interface PartImg { small: HTMLCanvasElement; big: HTMLCanvasElement }
/** turn: per hand frame, degrees (clockwise) that bring the frame's hand in line with the forearm. */
export type HandTurn = Partial<Record<HandFrame, Record<Side, number>>>;
export type Parts = Record<PartId, PartImg> & { hands: Record<Side, Partial<Record<HandFrame, PartImg>>>; turn: HandTurn };

/**
 * Cut layers (already painted, on the 128 grid) into parts. The arm/torso split follows the gap between them.
 * `frames`: per hand frame, the same layers with that frame's hands in place of the body's own (only the hands are cut).
 */
export function cutParts(datas: ImageData[], sk: Skeleton, frames: Partial<Record<HandFrame, ImageData[]>> = {}, turn: HandTurn = {}): Parts {
  // Union silhouette, to find for every row where each arm ends and the torso begins.
  const solid = (x: number, y: number) => datas.some((d) => d.data[(y * N + x) * 4 + 3] > 40);
  const split: Record<Side, number[]> = { L: [], R: [] };
  let lastL = sk.L.shoulder[0] + 1, lastR = sk.R.shoulder[0] - 1;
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
  const reach = (side: Side, x: number, y: number) => {
    const j = sk[side], h = toBone(x, y, j.wrist, j.tip), outer = side === 'L' ? x < j.wrist[0] : x > j.wrist[0];
    return toBone(x, y, j.shoulder, j.elbow) <= ARM_REACH || toBone(x, y, j.elbow, j.wrist) <= ARM_REACH || h <= HAND_REACH || (outer && y > j.wrist[1] && h <= HAND_REACH_OUT);
  };
  // Past the torso's edge and near the arm's bones (a notch in a hem can move the edge in; the bones keep the leg out).
  const arm = (side: Side, x: number, y: number) =>
    y >= ARM_TOP && y <= ARM_BOTTOM && (side === 'L' ? x < split.L[y] : x > split.R[y]) && reach(side, x, y);
  const fore = (j: ArmJoints, x: number, y: number) => {
    const ax = j.wrist[0] - j.shoulder[0], ay = j.wrist[1] - j.shoulder[1];
    return (x - j.elbow[0]) * ax + (y - j.elbow[1]) * ay > 0;
  };
  /** Past the wrist, along the forearm. */
  const hand = (j: ArmJoints, x: number, y: number) => (x - j.wrist[0]) * (j.wrist[0] - j.elbow[0]) + (y - j.wrist[1]) * (j.wrist[1] - j.elbow[1]) > 0;
  const near = (p: P, x: number, y: number, r: number) => Math.hypot(x - p[0], y - p[1]) <= r;
  /** On the outer side of the upper arm's bone (away from the body), give or take a pixel: the round of the shoulder. */
  const outer = (side: Side, x: number, y: number) => {
    const j = sk[side], dx = j.elbow[0] - j.shoulder[0], dy = j.elbow[1] - j.shoulder[1];
    const nx = Math.abs(dy) * (side === 'L' ? -1 : 1), ny = -Math.abs(dx); // perpendicular, outward and up
    return (x - j.shoulder[0]) * nx + (y - j.shoulder[1]) * ny >= -Math.hypot(dx, dy);
  };
  /** Which parts a pixel is drawn in (more than one near a joint). */
  const partsOf = (x: number, y: number): PartId[] => {
    if (y < sk.neck[1]) return ['head'];
    for (const side of ['L', 'R'] as Side[]) {
      if (!arm(side, x, y)) continue;
      const j = sk[side];
      if (hand(j, x, y)) return near(j.wrist, x, y, WRIST_BALL) ? [`${side}hand`, `${side}fore`] : [`${side}hand`];
      if (fore(j, x, y)) {
        const out: PartId[] = [`${side}fore`];
        if (near(j.elbow, x, y, ELBOW_BALL)) out.push(`${side}upper`);
        if (near(j.wrist, x, y, WRIST_BALL)) out.push(`${side}hand`);
        return out;
      }
      const out: PartId[] = [`${side}upper`];
      if (near(j.elbow, x, y, ELBOW_BALL)) out.push(`${side}fore`);
      // The torso keeps the armpit side of the ball (it fills the seam under a raised arm); the outer round is the
      // cap's, or the torso would keep the resting shoulder as a lump beside a raised arm.
      if (near(j.shoulder, x, y, SHOULDER_BALL) && !outer(side, x, y)) out.push('torso');
      return out;
    }
    // The torso's side of the shoulder ball goes with the arm too, so the arm's end is round under the shoulder.
    for (const side of ['L', 'R'] as Side[]) if (near(sk[side].shoulder, x, y, SHOULDER_BALL)) return ['torso', `${side}upper`];
    return ['torso'];
  };
  const withCap = (x: number, y: number): PartId[] => {
    const ids = partsOf(x, y);
    for (const side of ['L', 'R'] as Side[]) {
      // Only the outer round (away from the body); the armpit side stays under the torso, or it would swing out
      // from the side as a lump when the arm is raised.
      if (ids.includes(`${side}upper`) && near(sk[side].shoulder, x, y, CAP_R) && outer(side, x, y)) return [...ids, `${side}cap`];
    }
    return ids;
  };
  const ids = Array.from({ length: N * N }, (_, q) => withCap(q % N, Math.floor(q / N)));
  /**
   * The art's own outline round the hinges: dark pixels on the figure's edge near a shoulder or elbow. They are left
   * out of every part, because once a part turns they would lie inside the figure as a crease; drawPose's outline,
   * drawn round the posed figure, replaces them.
   */
  const lum = (d: ImageData, i: number) => 0.3 * d.data[i] + 0.59 * d.data[i + 1] + 0.11 * d.data[i + 2];
  const top = (q: number) => { for (let k = datas.length - 1; k >= 0; k--) if (datas[k].data[q * 4 + 3] > 40) return k; return -1; };
  const nearHinge = (x: number, y: number) => (['L', 'R'] as Side[]).some((s) => near(sk[s].shoulder, x, y, SHOULDER_BALL + 4) || near(sk[s].elbow, x, y, ELBOW_BALL + 3));
  const seam = new Uint8Array(N * N);
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    const q = y * N + x, k = top(q);
    if (k < 0 || !nearHinge(x, y) || y < sk.neck[1] || lum(datas[k], q * 4) >= 50) continue;
    if ([q - 1, q + 1, q - N, q + N].some((o) => !solid(o % N, Math.floor(o / N)))) seam[q] = 1;
  }
  /**
   * Pixels of the given parts, from layers drawn bottom to top. With `handOwn`, the hand itself (past the wrist ball)
   * comes from the first layer alone: robe layers carry the outline of the hand they were drawn over, which would
   * show through a different hand. Around the wrist every layer counts, so a sleeve cuff stays.
   */
  const cut = (layers: ImageData[], want: PartId[], handOwn = false) => {
    const pdata = {} as Record<PartId, ImageData>;
    for (const id of want) pdata[id] = new ImageData(N, N);
    for (let q = 0; q < N * N; q++) {
      const i = q * 4;
      if (seam[q] && !handOwn) continue;
      const own = handOwn && ids[q].length === 1 && ids[q][0].endsWith('hand');
      for (const d of own ? layers.slice(0, 1) : layers) {
        if (d.data[i + 3] <= 40) continue;
        for (const id of ids[q]) { const t = pdata[id]?.data; if (t) { t[i] = d.data[i]; t[i + 1] = d.data[i + 1]; t[i + 2] = d.data[i + 2]; t[i + 3] = 255; } }
      }
    }
    return pdata;
  };
  const img = (d: ImageData): PartImg => ({ small: toCanvas(d), big: toCanvas(scale2x(scale2x(d))) });
  const all = cut(datas, ORDER);
  const parts = { hands: { L: {}, R: {} }, turn } as Parts;
  for (const id of ORDER) parts[id] = img(all[id]);
  parts.hands.L.rest = parts.Lhand; parts.hands.R.rest = parts.Rhand;
  for (const [frame, layers] of Object.entries(frames) as [HandFrame, ImageData[]][]) {
    const h = cut(layers, ['Lhand', 'Rhand'], true);
    parts.hands.L[frame] = img(h.Lhand); parts.hands.R[frame] = img(h.Rhand);
  }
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
    m[`${side}cap`] = about(body, j.shoulder, sign * capTurn(a.s));
    m[`${side}fore`] = about(m[`${side}upper`], j.elbow, sign * a.e);
    m[`${side}hand`] = about(m[`${side}fore`], j.wrist, sign * (a.w ?? 0) + (parts.turn?.[a.h ?? 'rest']?.[side] ?? 0));
  }
  for (const id of ORDER) {
    ctx.setTransform(m[id]);
    const side = id[0] as Side;
    const part = id.endsWith('hand') ? parts.hands[side][p[side].h ?? 'rest'] ?? parts[id] : parts[id];
    // Unrotated parts are drawn as they are; rotated ones from the 4× copy, sampled back to one pixel each.
    if (m[id].b === 0 && m[id].c === 0) ctx.drawImage(part.small, 0, 0);
    else ctx.drawImage(part.big, 0, 0, N, N);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const d = ctx.getImageData(0, 0, OUT_W, OUT_H);
  for (let i = 3; i < d.data.length; i += 4) d.data[i] = d.data[i] >= 110 ? 255 : 0;
  // Round the hinges: near each shoulder and elbow (where they are now), fill the notches the turn left.
  const hinges: [number, number][] = [];
  for (const side of ['L', 'R'] as Side[]) {
    const j = sk[side];
    for (const [mm, pt] of [[m[`${side}upper`], j.shoulder], [m[`${side}fore`], j.elbow]] as [DOMMatrix, P][]) {
      const q = mm.transformPoint(new DOMPoint(pt[0], pt[1]));
      hinges.push([q.x, q.y]);
    }
  }
  fillNotches(d, hinges, HINGE_FILL_R);
  if (outlineCol) outline(d, outlineCol, 255);
  ctx.putImageData(d, 0, 0);
}

/** How far from a hinge notches are filled. */
const HINGE_FILL_R = 10;
/**
 * Fill notches near the given points: an empty pixel with at least 5 of its 8 neighbours filled is a dent in the
 * outline (a convex edge never has more than 3), so it takes its filled neighbours' most common colour. Two passes
 * round off a two-pixel dent; edges that bulge out are left alone.
 */
export function fillNotches(d: ImageData, at: [number, number][], r: number) {
  const w = d.width, h = d.height, px = d.data;
  for (let pass = 0; pass < 2; pass++) {
    const fills: [number, number][] = [];
    for (const [cx, cy] of at) {
      for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(h - 2, Math.ceil(cy + r)); y++) {
        for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(w - 2, Math.ceil(cx + r)); x++) {
          if (px[(y * w + x) * 4 + 3] || Math.hypot(x - cx, y - cy) > r) continue;
          const cols = new Map<number, number>();
          let n = 0, best = -1, bestN = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const k = ((y + dy) * w + x + dx) * 4;
            if (!px[k + 3]) continue;
            n++;
            const key = k, c = (px[k] << 16) | (px[k + 1] << 8) | px[k + 2], cn = (cols.get(c) ?? 0) + 1;
            cols.set(c, cn);
            if (cn > bestN) { bestN = cn; best = key; }
          }
          if (n >= 5) fills.push([(y * w + x) * 4, best]);
        }
      }
    }
    for (const [k, from] of fills) { px[k] = px[from]; px[k + 1] = px[from + 1]; px[k + 2] = px[from + 2]; px[k + 3] = 255; }
  }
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

/** Blend two poses (t 0..1); the hand frame switches halfway. */
export function mix(a: Pose, b: Pose, t: number): Pose {
  const l = (x: number, y: number) => x + (y - x) * t;
  const arm = (p: Arm, q: Arm): Arm => ({ s: l(p.s, q.s), e: l(p.e, q.e), w: l(p.w ?? 0, q.w ?? 0), h: t < 0.5 ? p.h ?? 'rest' : q.h ?? 'rest' });
  return { dx: l(a.dx, b.dx), dy: l(a.dy, b.dy), head: l(a.head, b.head), headDy: l(a.headDy, b.headDy), L: arm(a.L, b.L), R: arm(a.R, b.R) };
}

/** Ease out with a little overshoot that settles (k: how much). */
const easeBack = (t: number, k = 1.5) => 1 + (k + 1) * (t - 1) ** 3 + k * (t - 1) ** 2;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
/** How long a move takes, and when each joint starts (as a share of it): the shoulder leads, the hand trails. */
const MOVE_MS = 360;
const DELAY = { body: 0, s: 0, head: 0.12, e: 0.14, w: 0.28 };

/**
 * Blend a move at u (0..1 of MOVE_MS) with overlapping action: each joint starts a little after the one before and
 * overshoots slightly before settling, so a raised arm leads with the shoulder and the hand follows through.
 */
export function blend(a: Pose, b: Pose, u: number): Pose {
  const at = (d: number, ease: (t: number) => number) => ease(Math.max(0, Math.min(1, (u - d) / (1 - d))));
  const l = (x: number, y: number, t: number) => x + (y - x) * t;
  const tb = at(DELAY.body, easeOut), ts = at(DELAY.s, (t) => easeBack(t, 1.2)), th = at(DELAY.head, (t) => easeBack(t, 1.6));
  const te = at(DELAY.e, (t) => easeBack(t, 1.4)), tw = at(DELAY.w, (t) => easeBack(t, 2));
  const arm = (p: Arm, q: Arm): Arm => ({ s: l(p.s, q.s, ts), e: l(p.e, q.e, te), w: l(p.w ?? 0, q.w ?? 0, tw), h: tw < 0.35 ? p.h ?? 'rest' : q.h ?? 'rest' });
  return { dx: l(a.dx, b.dx, tb), dy: l(a.dy, b.dy, tb), head: l(a.head, b.head, th), headDy: l(a.headDy, b.headDy, th), L: arm(a.L, b.L), R: arm(a.R, b.R) };
}

/** Motion is stepped at this many frames a second, so it reads as pixel animation rather than smooth tweening. */
const FPS = 12;

/**
 * A pose that moves: blends toward a target with overlapping action, breathes and sways at rest, shudders when hit,
 * and drops back to idle after a short reaction.
 */
export class Animator {
  private from: Pose = POSES.idle;
  private to: Pose = POSES.idle;
  private toName: PoseName = 'idle';
  private t0 = 0;
  private back = 0;
  /**
   * Play a pose. Reactions (hit, cast, point) return to idle on their own; victory and defeat stay unless `holdMs`
   * says how long to hold them (0: stay).
   */
  play(name: PoseName, holdMs?: number, now = performance.now()) {
    this.from = this.at(now, false); this.to = POSES[name]; this.toName = name; this.t0 = now;
    const hold = holdMs ?? (name === 'idle' || name === 'victory' || name === 'defeat' ? 0 : name === 'hit' ? 650 : 1400);
    this.back = hold ? now + hold : 0;
  }
  at(now = performance.now(), live = true): Pose {
    if (this.back && now > this.back) { this.back = 0; this.from = this.at(now, false); this.to = POSES.idle; this.toName = 'idle'; this.t0 = now; }
    const step = live ? Math.floor(now / (1000 / FPS)) * (1000 / FPS) : now;
    const u = Math.min(1, Math.max(0, (step - this.t0) / MOVE_MS));
    const p = blend(this.from, this.to, u);
    if (!live) return p;
    const sec = step / 1000;
    // A hit shudders the body sideways, dying away.
    const since = (step - this.t0) / 1000;
    const shake = this.toName === 'hit' && since < 0.4 ? Math.round(Math.sin(since * 40) * 2 * (1 - since / 0.4)) : 0;
    // Breathing: the body rises a pixel and the shoulders ease out, every 1.6 s; at rest the arms sway a little,
    // out of step with each other, and the head drifts.
    const b = Math.floor(sec / 0.8) % 2;
    const rest = this.toName === 'idle' && u >= 1 ? 1 : 0;
    const swayL = rest * Math.round(Math.sin(sec * 1.7) * 2), swayR = rest * Math.round(Math.sin(sec * 1.7 + 2.1) * 2);
    const drift = rest * Math.round(Math.sin(sec * 0.9) * 2);
    return {
      ...p, dx: p.dx + shake, dy: p.dy - b, head: p.head + drift,
      L: { ...p.L, s: p.L.s + b * 2 + swayL, w: p.L.w + swayL * 2 }, R: { ...p.R, s: p.R.s + b * 2 + swayR, w: p.R.w + swayR * 2 },
    };
  }
}
