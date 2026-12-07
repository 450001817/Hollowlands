// Hand-drawn face marks and hairstyles for the rig kit (used by scripts/build-rig.mjs).
// The PixelLab edits drew some of these too faintly to read at game size (a scar of scattered specks, a braid that
// was only an outline), so they are drawn here as pixel art instead, placed from the base body's own skull outline
// and eye sockets. Skin and hair are shade maps (0/64/128/192/255) like the rest of the kit; other colours are kept.

/** A small fixed hash in 0..1, so the drawing is the same on every build. */
const hash = (x, y, s = 0) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/**
 * The head as the base body draws it: per row, the skull outline's outermost pixels, and the eye sockets.
 * eyes: [[x0, y0, x1, y1], …] viewer's left first.
 */
export function headOf(base, N, eyes) {
  const lumAt = (x, y) => { const i = (y * N + x) * 4; return base[i + 3] > 40 ? 0.3 * base[i] + 0.59 * base[i + 1] + 0.11 * base[i + 2] : -1; };
  const rows = {};
  let top = 99;
  for (let y = 4; y <= 34; y++) {
    let L = -1, R = -1;
    for (let x = 50; x <= 78; x++) if (lumAt(x, y) >= 0) { if (L < 0) L = x; R = x; }
    if (L >= 0) { rows[y] = [L, R]; top = Math.min(top, y); }
  }
  const dark = (x, y) => { const l = lumAt(x, y); return l >= 0 && l < 60; };
  const skin = (x, y) => { const l = lumAt(x, y); if (l < 60) return false; const i = (y * N + x) * 4; const r = base[i], g = base[i + 1], b = base[i + 2]; return Math.max(r, g, b) - Math.min(r, g, b) < 14 && r - b < 7; };
  const cx = (rows[top + 4][0] + rows[top + 4][1]) / 2;
  return { rows, top, cx, eyes, dark, skin };
}

// ───────────── Face marks ─────────────
/** Returns {skin, rest} buffers for face mark `face`, or null to keep what the edit drew. */
export function drawFace(face, head, N) {
  const skin = Buffer.alloc(N * N * 4), rest = Buffer.alloc(N * N * 4);
  const S = (x, y, v) => { const i = (y * N + x) * 4; skin[i] = skin[i + 1] = skin[i + 2] = v; skin[i + 3] = 255; rest[i + 3] = 0; };
  const C = (x, y, hex) => { const i = (y * N + x) * 4, [r, g, b] = rgb(hex); rest[i] = r; rest[i + 1] = g; rest[i + 2] = b; rest[i + 3] = 255; skin[i + 3] = 0; };
  const [eL, eR] = head.eyes;
  const { dark } = head;
  if (face === 1) {
    // Scarred: an old cut from the brow, through the right eye, down to the cheek: a dark welt lit on one side and
    // shadowed on the other, crossed by three stitch marks.
    const ex = (eR[0] + eR[2]) / 2, y0 = head.top + 3, y1 = eR[3] + 6;
    for (let y = y0; y <= y1; y++) {
      const x = Math.round(ex - 2 + ((y - y0) / (y1 - y0)) * 3);
      if (dark(x, y)) continue;
      C(x, y, '#5c2622');
      if (!dark(x + 1, y)) S(x + 1, y, 255);
      if (!dark(x - 1, y)) S(x - 1, y, 64);
      if ((y - y0) % 4 === 1) { if (!dark(x - 1, y)) C(x - 1, y, '#2a1512'); if (!dark(x + 1, y)) C(x + 1, y, '#2a1512'); }
    }
    return { skin, rest };
  }
  if (face === 2) {
    // Sewn eye: the left socket sunk shut under a lid, a seam across it, pale twine stitched over the seam.
    const [x0, y0, x1, y1] = eL, ym = Math.round((y0 + y1) / 2);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) S(x, y, y < ym ? 128 : 64);
    for (let x = x0 - 1; x <= x1 + 1; x++) C(x, ym, '#24140f');
    for (const x of [x0, x1]) { C(x, ym - 1, '#cbb68c'); C(x, ym + 1, '#cbb68c'); C(x, ym, '#9c875e'); }
    return { skin, rest };
  }
  if (face === 3) {
    // Rune-branded: a soul rune burned into the forehead in deep violet, glowing white at its heart (dark enough to
    // read on the palest skin, bright enough on the darkest).
    const glyph = ['.#...#.', '..#.#..', '...#...', '.#####.', '...#...', '...#...'];
    const gx = Math.round(head.cx) - 3, gy = head.top + 2;
    for (let r = 0; r < glyph.length; r++) for (let c = 0; c < 7; c++) {
      const x = gx + c, y = gy + r;
      if (glyph[r][c] === '#') C(x, y, c === 3 && (r === 2 || r === 3) ? '#f3e6ff' : r === 3 ? '#a463f0' : '#7d3fc8');
    }
    return { skin, rest };
  }
  if (face === 4) {
    // Ash-painted: a band of grave ash across the eyes (the sockets left dark, like a mask), a stripe down the brow,
    // three down the chin; ragged at the edges.
    const ash = (x, y, edge) => { if (dark(x, y) || !head.skin(x, y)) return; if (edge && hash(x, y) < 0.4) return; C(x, y, hash(x, y, 2) < 0.3 ? '#b3ac9f' : '#dcd6ca'); };
    const y0 = eL[1] - 1, y1 = eL[3] + 1;
    for (let y = y0 - 1; y <= y1 + 1; y++) {
      const [L, R] = head.rows[y];
      for (let x = L + 1; x < R; x++) ash(x, y, y === y0 - 1 || y === y1 + 1);
    }
    for (let y = head.top + 2; y < y0 - 1; y++) ash(Math.round(head.cx), y, false);
    for (const dx of [-3, 0, 3]) for (let y = y1 + 4; y <= y1 + 9; y++) ash(Math.round(head.cx) + dx, y, y === y1 + 9);
    return { skin, rest };
  }
  return null;
}

// ───────────── Hairstyles ─────────────
/** A hair shade map for hairstyle `hair`, or null to keep what the edit drew. */
export function drawHair(hair, head, N) {
  const out = Buffer.alloc(N * N * 4);
  const P = (x, y, v) => { if (x < 0 || y < 0 || x >= N || y >= N) return; const i = (y * N + x) * 4; out[i] = out[i + 1] = out[i + 2] = v; out[i + 3] = 255; };
  const has = (x, y) => out[(y * N + x) * 4 + 3] > 0;
  const { rows, top, cx } = head;

  /** Hair over the skull from the crown down to a hairline (lower at the temples), one pixel proud of the outline. */
  const cap = (front, temple, shadeAt) => {
    for (let y = top - 1; y <= temple + 1; y++) {
      const [L, R] = rows[Math.max(top, y)];
      const half = (R - L) / 2;
      for (let x = L - 1; x <= R + 1; x++) {
        const t = Math.abs(x - cx) / half;
        const line = front + (temple - front) * t * t + (hash(x, 7) < 0.5 ? 1 : 0);
        if (y > line) continue;
        if (y === top - 1 && (x <= L + 1 || x >= R - 1)) continue; // round the crown
        P(x, y, shadeAt(x, y));
      }
    }
  };
  /** Dark rim: hair pixels with an empty side (or the skin below) are the hair's outline. */
  const rim = () => {
    const edge = [];
    for (let y = 1; y < 60; y++) for (let x = 40; x < 90; x++) {
      if (!has(x, y)) continue;
      if (!has(x - 1, y) || !has(x + 1, y) || !has(x, y - 1)) edge.push([x, y]);
    }
    for (const [x, y] of edge) P(x, y, 0);
  };
  /** A plaited braid hanging along a path of centre points (one per row), with a tie and a tuft at the end. */
  const braid = (path) => {
    path.forEach(([x, y], r) => {
      const lobe = Math.floor(r / 2) % 2, low = r % 2;
      const row = lobe ? (low ? [64, 128, 192, 64] : [64, 192, 255, 192]) : (low ? [64, 192, 128, 64] : [192, 255, 192, 64]);
      for (let c = 0; c < 4; c++) P(x - 2 + c, y, row[c]);
      P(x - 3, y, 0); P(x + 2, y, 0);
    });
    const [ex, ey] = path[path.length - 1];
    for (let c = -2; c <= 1; c++) P(ex + c, ey + 1, 0); // the tie
    P(ex - 3, ey + 1, 0); P(ex + 2, ey + 1, 0);
    P(ex - 2, ey + 2, 128); P(ex, ey + 2, 192); P(ex + 1, ey + 2, 128); P(ex - 1, ey + 2, 64);
    P(ex - 2, ey + 3, 64); P(ex, ey + 3, 128); P(ex + 1, ey + 4, 64);
  };
  /** From beside the ear, down past the jaw, then in over the collarbone and down the chest. side -1 left, 1 right. */
  const braidPath = (side, y0, y1) => {
    const [L, R] = rows[y0];
    const sx = side < 0 ? L : R, pts = [];
    for (let y = y0; y <= y1; y++) {
      const inward = Math.max(0, Math.min(4, Math.floor((y - (y0 + 9)) / 2)));
      pts.push([sx - side * inward, y]);
    }
    return pts;
  };

  if (hair === 1) {
    // Thin wisps: a balding scalp with a few strands combed across it, and straggly strands hanging past the ears.
    for (const d of [-4, -1, 2, 5]) {
      for (let y = top + 1; y <= top + 6; y++) {
        const x = Math.round(cx + d * (1 + (y - top) * 0.25));
        const [L, R] = rows[y];
        if (x <= L || x >= R) continue;
        P(x, y, (y + d) % 3 ? 192 : 128);
      }
    }
    for (const s of [-1, 1]) for (const k of [0, 1, 2]) {
      const len = 12 + k * 3 + (s > 0 ? 2 : 0), y0 = top + 3 + k;
      for (let y = y0; y <= y0 + len; y++) {
        const [L, R] = rows[Math.min(y, top + 22)];
        const x = (s < 0 ? L : R) + s * (k === 1 ? 2 : 1) + (k === 2 ? -s : 0) + Math.round(Math.sin(y * 0.45 + k * 2) * 0.7);
        P(x, y, y > y0 + len - 2 ? 128 : (y + k) % 4 ? 192 : 255);
        if (!has(x + s, y)) P(x + s, y, 0); // a dark edge against the background
      }
    }
    return out;
  }
  if (hair === 3) {
    // Matted braid: a heavy matted cap and one thick braid over the left shoulder.
    cap(top + 4, top + 9, (x, y) => [128, 192, 192, 255][Math.floor(hash(Math.floor((x - cx) / 2), Math.floor(y / 2), 3) * 4)] - (y > top + 5 ? 64 : 0));
    braid(braidPath(-1, top + 9, top + 34));
    rim();
    return out;
  }
  if (hair === 6) {
    // Twin braids: hair parted down the middle, a braid either side.
    cap(top + 3, top + 9, (x, y) => (Math.round(x) === Math.round(cx) ? 0 : x < cx ? (((x + y) % 3) ? 192 : 128) : (((x - y) % 3) ? 192 : 128)));
    braid(braidPath(-1, top + 9, top + 30));
    braid(braidPath(1, top + 9, top + 30));
    rim();
    return out;
  }
  if (hair === 4) {
    // Topknot: combed tight back to the crown and bound in a knot on top.
    const ky = top - 4;
    cap(top + 3, top + 8, (x, y) => {
      const a = Math.atan2(x - cx, y - ky);
      return Math.floor(a * 9) % 2 ? 192 : 128;
    });
    for (let y = ky - 3; y <= ky + 3; y++) for (let x = Math.round(cx) - 4; x <= Math.round(cx) + 3; x++) {
      const d = Math.hypot(x + 0.5 - cx, y - ky);
      if (d > 3.6) continue;
      P(x, y, d < 1.5 ? 255 : (x < cx) === (y < ky) ? 192 : 128);
    }
    for (let x = Math.round(cx) - 3; x <= Math.round(cx) + 2; x++) P(x, ky + 3, 0); // the binding
    rim();
    return out;
  }
  return null;
}
