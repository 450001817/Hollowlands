// Re-prints the rules text on card renders whose rules changed, using the glyphs traced from the cards themselves
// (scripts/out/glyphs.json + scripts/extra-glyphs.json), so the new text matches the original lettering.
// Originals are backed up once to ../Prototype/_original/<Region>/<id>.png; output goes to ../Prototype and public/cards.
// Usage: node scripts/retext-cards.mjs CardId [CardId ...]   (text comes from src/game/cards.ts)
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { applyRemaster, flipSoulDigit, groupMask, groupRenders, remasteredArt } from './card-art.mjs';
import { gildFrame, printBanner, printNumber, traceBannerFont } from './card-print.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
const proto = path.join(root, '..', 'Prototype');
const G = JSON.parse(fs.readFileSync(path.join(root, 'scripts/out/glyphs.json'), 'utf8'));
const extra = JSON.parse(fs.readFileSync(path.join(root, 'scripts/extra-glyphs.json'), 'utf8'));
const glyphs = { ...G.glyphs };
for (const [ch, g] of Object.entries(extra)) if (!glyphs[ch] || g.force) glyphs[ch] = { ...g, w: g.rows[0].length };
const SPACE = G.spaceW;

// Card text from cards.ts.
const src = fs.readFileSync(path.join(root, 'src/game/cards.ts'), 'utf8');
// Rules text may be in single or double quotes.
const STR = `('(?:[^'\\\\]|\\\\.)*'|"(?:[^"\\\\]|\\\\.)*")`;
const unq = (q) => q.slice(1, -1).replace(/\\(['"])/g, '$1');
function cardInfo(id) {
  const c = new RegExp(`cr\\('(\\w+)', '${id}', '([^']+)', (\\d+), (\\d+), ${STR}`).exec(src);
  if (c) return { kind: 'creature', region: c[1], name: c[2], power: +c[3], souls: +c[4], text: unq(c[5]) };
  const sp = new RegExp(`sp\\('(\\w+)', '${id}', '([^']+)', (\\d+), ${STR}`).exec(src);
  if (sp) return { kind: 'spell', region: sp[1], name: sp[2], cost: +sp[3], text: unq(sp[4]) };
  const st = new RegExp(`starter\\('${id}', '([^']+)', (\\d+), ${STR}`).exec(src);
  if (st) return { kind: 'starter', region: 'Basics', name: st[1], text: unq(st[3]) };
  throw new Error(`card ${id} not found`);
}

// Keywords are bold when they lead the text ("Allure. Nimble. …"); trigger words ("Death:") are bold anywhere.
// On husks every keyword is bold wherever it appears ("gain Rush", "Drown them"), with its endings (Drowned, Condemns).
const KEYWORD = /^(Horde|Allure|Nimble|Rush|Stealth|Nullify|Cannibalize|Canabalize|Canibalize)\.$/;
const HUSK_KEYWORD = /^(Horde|Allure|Nimble|Rush|Stealth|Nullify|Cannibalize|Canabalize|Canibalize|Drown|Condemn|Banish)(s|ed|ing)?[.,;:!?)]*$/;
const TRIGGER = /^(Summon|Death|Ambush|Bloodlust|Battle|Command):$/;
// Text box interiors on the 750×1050 renders (spells have a taller box; the cost badge notches into its bottom).
const BOXES = { creature: { x0: 92, y0: 668, x1: 658, y1: 904 }, spell: { x0: 92, y0: 612, x1: 658, y1: 886 } };
BOXES.starter = { x0: 92, y0: 668, x1: 658, y1: 910 }; // starters: creature layout, but the box runs a little deeper
let BOX = BOXES.creature;
const PAD = 14;

async function load(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, W: info.width, H: info.height };
}
const px = (img, x, y) => { const i = (y * img.W + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const luma = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;
function mode(list) {
  const m = new Map();
  for (const c of list) { const k = c.join(','); m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
}

/** Size of one font pixel in screen pixels: the most common short horizontal ink run in the text box. */
function pixelScale(img) {
  const runs = new Map();
  for (let y = BOX.y0; y < BOX.y1; y++) {
    let run = 0;
    for (let x = BOX.x0; x < BOX.x1; x++) {
      if (luma(px(img, x, y)) < 90) run++;
      else { if (run > 0 && run < 12) runs.set(run, (runs.get(run) ?? 0) + 1); run = 0; }
    }
  }
  return [...runs].sort((a, b) => b[1] - a[1])[0][0];
}

function layout(text, maxW, husk) {
  let leading = true;
  const words = text.split(/\s+/).map((w) => {
    const bold = (leading && KEYWORD.test(w)) || TRIGGER.test(w) || (husk && HUSK_KEYWORD.test(w));
    if (!KEYWORD.test(w)) leading = false;
    return { w, bold };
  });
  const width = (t) => [...t.w].reduce((a, ch) => a + (glyphs[ch] ? glyphs[ch].w + 1 + (t.bold ? 1 : 0) : SPACE), 0) - 1;
  const lines = [];
  let cur = [];
  for (const t of words) {
    const tryLine = [...cur, t];
    const lw = tryLine.reduce((a, x) => a + width(x), 0) + (tryLine.length - 1) * SPACE;
    if (cur.length && lw > maxW) { lines.push(cur); cur = [t]; } else cur = tryLine;
  }
  if (cur.length) lines.push(cur);
  return lines.map((l) => ({ words: l, w: l.reduce((a, x) => a + width(x), 0) + (l.length - 1) * SPACE }));
}

/** Battle spells (`battle: true` anywhere in the card's definition) carry a faint blade watermark in the text box. */
const CARD_STARTS = [...src.matchAll(/^ {2}(sp|cr|starter)\('(\w+)', '(\w+)'/gm)];
const BATTLE_SPELLS = CARD_STARTS.flatMap((m, k) => {
  const chunk = src.slice(m.index, k + 1 < CARD_STARTS.length ? CARD_STARTS[k + 1].index : src.length);
  return m[1] === 'sp' && /battle: true/.test(chunk) ? [{ region: m[2], id: m[3] }] : [];
});
const isBattleSpell = (id) => BATTLE_SPELLS.some((b) => b.id === id);
/** Legendaries (`legendary: true` in the card's definition) get a gold frame. */
const LEGENDARY = CARD_STARTS.flatMap((m, k) => /legendary: true/.test(src.slice(m.index, k + 1 < CARD_STARTS.length ? CARD_STARTS[k + 1].index : src.length)) ? [m[3]] : []);
let battleBoxCache = null;
/**
 * The battle-spell text box with no text: for every pixel, the most common colour across all battle spells'
 * untouched renders. The rules text differs from card to card, so what remains is the parchment and the watermark.
 */
async function battleBox() {
  if (battleBoxCache) return battleBoxCache;
  const B = BOXES.spell, W = B.x1 - B.x0, H = B.y1 - B.y0;
  const imgs = [];
  for (const { region, id } of BATTLE_SPELLS) {
    const orig = path.join(proto, '_original', region, `${id}.png`);
    const file = fs.existsSync(orig) ? orig : path.join(proto, region, `${id}.png`);
    if (fs.existsSync(file)) imgs.push(await load(file));
  }
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const count = new Map();
    let best = null, bestN = 0;
    for (const im of imgs) {
      const c = px(im, B.x0 + x, B.y0 + y);
      if (luma(c) < 110) continue; // rules-text ink never counts; the watermark and parchment are much lighter
      const key = (c[0] << 16) | (c[1] << 8) | c[2];
      const n = (count.get(key) ?? 0) + 1;
      count.set(key, n);
      if (n > bestN) { bestN = n; best = c; }
    }
    out.set(best, (y * W + x) * 3);
  }
  battleBoxCache = { px: (x, y) => { const i = ((y - B.y0) * W + (x - B.x0)) * 3; return [out[i], out[i + 1], out[i + 2]]; } };
  return battleBoxCache;
}

async function retext(id) {
  const info = cardInfo(id);
  BOX = BOXES[info.kind];
  const file = path.join(proto, info.region, `${id}.png`);
  const backup = path.join(proto, '_original', info.region, `${id}.png`);
  // A card with no printed original is built on the untouched render of a card of the same kind and region.
  const base = TEMPLATE[id] ? path.join(proto, '_original', info.region, `${TEMPLATE[id]}.png`) : backup;
  if (!TEMPLATE[id] && !fs.existsSync(backup)) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(file, backup); }
  const img = await load(base); // always start from an untouched original
  if (LEGENDARY.includes(id)) {
    await gildFrame(img, groupRenders(root, info.kind, info.region));
  }
  // A new or renamed card: its name in the banner; changed numbers: reprinted in the badges (Soul upside down, as printed).
  if (TEMPLATE[id] || RENAMED.includes(id)) printBanner(img, info.kind, info.name, font ??= await traceBannerFont(root));
  for (const which of TEMPLATE[id] ? (info.kind === 'creature' ? ['power', 'soul'] : ['cost']) : NUMBERS[id] ?? []) {
    await printNumber(root, img, which === 'soul' ? 'soul' : 'bottom', which === 'soul' ? info.souls : which === 'power' ? info.power : info.cost);
  }
  // Remastered illustration (if any), then the Soul Value the right way up, then the new rules text below.
  await applyRemaster(img, remasteredArt(root, info.region, id), info.kind, await groupMask(info.kind, groupRenders(root, info.kind, info.region)));
  if (info.kind === 'creature') flipSoulDigit(img); // Soul Value reads the right way up in the video game
  // The standard rules-text pixel is 4 screen px (a few cards print extra-large text, which would skew a measurement).
  const s = Math.min(4, pixelScale(img));
  const inner = [];
  for (let y = BOX.y0; y < BOX.y1; y += 3) for (let x = BOX.x0; x < BOX.x1; x += 3) inner.push(px(img, x, y));
  const parch = mode(inner);
  const ink = mode(inner.filter((c) => luma(c) < 90));
  // The parchment's real left and right edges (inside the brown bevel): the text is centred on them, and old ink is
  // cleared right up to them. Scanned outward from the middle on several rows; the outermost stop is the bevel.
  const edge = (dir) => {
    let far = dir < 0 ? img.W : 0;
    for (let y = BOX.y0 + 20; y < BOX.y1 - 20; y += 6) {
      let run = 0;
      for (let x = 375; x > 40 && x < img.W - 40; x += dir) {
        if (luma(px(img, x, y)) < 150) { if (++run >= 6) { const e = x - dir * 6; far = dir < 0 ? Math.min(far, e) : Math.max(far, e); break; } } else run = 0;
      }
    }
    return far;
  };
  const PL = edge(-1), PR = edge(1); // first and last parchment columns
  // The badge notches into the box's bottom middle, edged with the same brown bevel as the box: found on the untouched
  // card (no ink is bevel-brown), so clearing never paints over it and the text is kept clear of it.
  const bevel = px(img, PL - 2, (BOX.y0 + BOX.y1) >> 1);
  const isBevel = (q) => Math.abs(q[0] - bevel[0]) + Math.abs(q[1] - bevel[1]) + Math.abs(q[2] - bevel[2]) < 24;
  let notch = img.H;
  for (const nx of [345, 375, 405]) { let y = (BOX.y0 + BOX.y1) >> 1; while (y < img.H - 1 && !isBevel(px(img, nx, y))) y++; notch = Math.min(notch, y); }
  let nx0 = 375, nx1 = 375;
  while (isBevel(px(img, nx0 - 1, notch))) nx0--;
  while (isBevel(px(img, nx1 + 1, notch))) nx1++;
  const inNotch = (x, y) => y >= notch && x >= nx0 - 16 && x <= nx1 + 16 && (isBevel(px(img, x, y)) || luma(px(img, x, y)) < 60);
  // Clear the old text: battle spells back to their watermarked text box, everything else to plain parchment.
  const blank = info.kind === 'spell' && isBattleSpell(id) ? await battleBox() : null;
  for (let y = BOX.y0; y < BOX.y1; y++) for (let x = PL; x <= PR; x++) {
    if (inNotch(x, y)) continue; // the badge's bevel and outline stay
    const i = (y * img.W + x) * 4;
    const c = blank && x >= BOX.x0 && x < BOX.x1 ? blank.px(x, y) : parch;
    img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
  }
  // Largest scale (a multiple of the original pixel size) at which the text fits.
  // Try roomy settings first; long texts fall back to tighter line spacing and a smaller margin.
  // Side margins stay fixed; only the vertical margin and line gap tighten.
  const boxW = BOX.x1 - BOX.x0 - PAD * 2 - 8;
  // The text box's real top and bottom (measured in its left margin, where no text or watermark is), and the top of
  // the badge that notches into its bottom middle. Text is centred on the box and kept clear of the notch.
  // (Read away from the bevelled corners, after the old text is cleared; the watermark only sits in the middle.)
  const vEdge = (dir) => Math.max(...[200, 550].map((x) => { let y = (BOX.y0 + BOX.y1) >> 1; while (luma(px(img, x, y + dir)) >= 150) y += dir; return dir * y; })) * dir;
  const PT = vEdge(-1), PB = vEdge(1);
  // Old text can run past the nominal box: clear the whole parchment, badge excepted (and its bevelled corners kept).
  for (let y = PT; y <= PB; y++) for (let x = PL; x <= PR; x++) {
    if (y >= BOX.y0 && y < BOX.y1) continue; // done above
    const q = px(img, x, y);
    if (inNotch(x, y) || luma(q) >= 150 || isBevel(q)) continue; // only ink goes; parchment, bevel and badge stay
    const i = (y * img.W + x) * 4;
    img.data[i] = parch[0]; img.data[i + 1] = parch[1]; img.data[i + 2] = parch[2];
  }
  const midY = (PT + PB + 1) / 2;
  const room = (py) => 2 * Math.min(midY - (PT + py), Math.min(PB + 1, notch) - py - midY); // symmetric about the middle
  // A block's ink, in font pixels from the first line's top: the tallest glyph on the first line down to the deepest
  // descender on the last. Text is fitted and centred by its ink, not its nominal line boxes.
  const vSpan = (line) => {
    let up = 0, down = 0;
    for (const t of line.words) for (const ch of t.w) { const g = glyphs[ch]; if (g) { up = Math.max(up, g.above); down = Math.max(down, g.rows.length - g.above); } }
    return [up, down];
  };
  const inkOf = (ls, line) => [8 - vSpan(ls[0])[0], (ls.length - 1) * line + 8 + vSpan(ls[ls.length - 1])[1]];
  let k = s, lines = [], LINE = 12, padY = PAD, fitted = false;
  for (const [mult, line, py] of [[2, 12, PAD], [1.75, 12, PAD], [1.5, 12, PAD], [1.25, 12, PAD], [1, 12, PAD], [1, 11, 8], [1, 10, 6], [0.875, 10, 6], [0.75, 10, 6]]) { // last two: a smaller type for the longest texts
    const kk = s * mult, bh = room(py);
    const ls = layout(info.text, Math.floor(boxW / kk), info.kind !== 'spell');
    const [a, b] = inkOf(ls, line);
    if ((b - a) * kk <= bh && ls.every((l) => l.w * kk <= boxW)) { k = kk; lines = ls; LINE = line; padY = py; fitted = true; break; }
  }
  if (!fitted) throw new Error(`${id}: text doesn't fit the box; shorten it`);
  const [inkTop, inkBot] = inkOf(lines, LINE);
  let top = Math.round(midY - ((inkTop + inkBot) / 2) * k);
  // Each line is centred by its ink (glyphs carry blank columns, so advance widths would push the text right).
  const centre = (PL + PR + 1) / 2;
  const inkSpan = (line) => {
    let u = 0, lo = Infinity, hi = -Infinity;
    for (const [wi, t] of line.words.entries()) {
      if (wi) u += SPACE;
      for (const ch of t.w) {
        const g = glyphs[ch];
        if (!g) { u += SPACE; continue; }
        g.rows.forEach((row) => [...row].forEach((c, cx) => { if (c === '#') { lo = Math.min(lo, u + cx); hi = Math.max(hi, u + cx + 1 + (t.bold ? 1 : 0)); } }));
        u += g.w + 1 + (t.bold ? 1 : 0);
      }
    }
    return [lo, hi];
  };
  for (const line of lines) {
    const [lo, hi] = inkSpan(line);
    let x = Math.round(centre - ((lo + hi) / 2) * k);
    const base = top + 8 * k; // baseline
    for (const [wi, t] of line.words.entries()) {
      if (wi) x += SPACE * k;
      for (const ch of t.w) {
        const g = glyphs[ch];
        if (!g) { x += SPACE * k; continue; }
        g.rows.forEach((row, r) => [...row].forEach((c, cx) => {
          if (c !== '#') return;
          for (const dx of t.bold ? [0, 1] : [0]) {
            const X0 = Math.round(x + (cx + dx) * k), X1 = Math.round(x + (cx + dx + 1) * k);
            const Y0 = Math.round(base - (g.above - r) * k), Y1 = Math.round(base - (g.above - r - 1) * k);
            for (let yy = Y0; yy < Y1; yy++) for (let xx = X0; xx < X1; xx++) {
              const i = (yy * img.W + xx) * 4;
              img.data[i] = ink[0]; img.data[i + 1] = ink[1]; img.data[i + 2] = ink[2];
            }
          }
        }));
        x += (g.w + 1 + (t.bold ? 1 : 0)) * k;
      }
    }
    top += LINE * k;
  }
  const png = await sharp(img.data, { raw: { width: img.W, height: img.H, channels: 4 } }).png().toBuffer();
  fs.writeFileSync(file, png);
  fs.writeFileSync(path.join(root, 'public/cards', info.region, `${id}.png`), png);
  console.log(`${id}: pixel ${s}, text x${(k / s).toFixed(2)}, ${lines.length} line(s)`);
}

/** Cards with no printed original, and the card whose untouched render they are built on (same kind and region). */
const TEMPLATE = {
  AzhogUndeadArtery: 'Grief', OubolithSoulReaper: 'Fear', KruscVoracious: 'Wendigo', LevianeothSurgingTide: 'Dread', // the Legendaries
  StormSurge: 'Noyade',
  IslandTortoise: 'Dread', MistGoblin: 'GorgingFish', NullMagic: 'Noyade', // the Vast expansion
};
/** Cards renamed since they were printed: the banner is re-set from cards.ts. */
const RENAMED = ['Waterhorse']; // now Kelpie
/** Numbers changed since printing, reprinted from cards.ts: 'power' / 'cost' (bottom badge) or 'soul' (top). */
const NUMBERS = {
  GoblinLord: ['power'], MurkGoblin: ['power'], FaeUnicorn: ['soul'],
  // The playtest rebalance (Hollowlands Card List): spell costs.
  AstralAwakening: ['cost'], Fevor: ['cost'], FireBlast: ['cost'], Portal: ['cost'], SurgeSummon: ['cost'], Swiftness: ['cost'],
  Enrage: ['cost'], AurorasGuidance: ['cost'], AwakenAncientMagic: ['cost'], BuriedinSnow: ['cost'], InteruptedHybernation: ['cost'],
  Bloat: ['cost'], Noyade: ['cost'], TidalWave: ['cost'],
  SnowBlind: ['cost'], Emergence: ['cost'], // the later rebalance
};
let font = null;

const RETEXTED = path.join(root, 'scripts/retexted.json');
const done = fs.existsSync(RETEXTED) ? JSON.parse(fs.readFileSync(RETEXTED, 'utf8')) : [];
for (const id of process.argv.slice(2)) { await retext(id); if (!done.includes(id)) done.push(id); }
fs.writeFileSync(RETEXTED, JSON.stringify(done.sort(), null, 1) + '\n');
