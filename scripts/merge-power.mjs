// Merges the simulated-match results in scripts/out/power/*.json (from src/bench/card-power.test.ts) into one table.
// A card's power is the win rate (%) of decks holding it: the average of random-deck and region-deck games, each
// shrunk toward 50% by 30 phantom games so rarely seen cards aren't over-trusted.
//   node scripts/merge-power.mjs   → scripts/out/power/merged.json (and prints a table)
import fs from 'fs';
import path from 'path';

const dir = 'scripts/out/power';
const files = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f));
const total = {};
let games = 0, draws = 0;
for (const f of files) {
  const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  games += r.games; draws += r.draws;
  for (const [id, s] of Object.entries(r.stat)) {
    const t = (total[id] ??= { n: 0, w: 0, nr: 0, wr: 0, nf: 0, wf: 0 });
    for (const k of Object.keys(t)) t[k] += s[k];
  }
}
const shrink = (w, n) => ((w + 15) / (n + 30)) * 100;
const out = {};
for (const [id, s] of Object.entries(total)) {
  const rand = shrink(s.wr, s.nr), focus = shrink(s.wf, s.nf);
  out[id] = { power: +((rand + focus) / 2).toFixed(1), random: +rand.toFixed(1), focused: +focus.toFixed(1), seen: s.n };
}
fs.writeFileSync(path.join(dir, 'merged.json'), JSON.stringify({ games, draws, cards: out }, null, 1));
const rows = Object.entries(out).sort((a, b) => b[1].power - a[1].power);
console.log(`${files.length} runs, ${games} games (${draws} draws), ${rows.length} cards`);
for (const [id, r] of rows) console.log(id.padEnd(24), String(r.power).padStart(5), ` random ${r.random}  focused ${r.focused}  seen ${r.seen}`);
