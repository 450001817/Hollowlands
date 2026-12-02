// Long computations (a bot planning its turn, a simulated match) give way to everything else on the server every few
// milliseconds, so one game's thinking never freezes the messages of every other game and battle. On a small server
// (Render's free plan has a tenth of a CPU) an uninterrupted bot search could otherwise hold everything for a second.
// In a browser there's nothing else waiting on it, so it carries straight on.

const immediate = (globalThis as { setImmediate?: (f: () => void) => void }).setImmediate;
/** How long a computation may run before giving way (ms). */
const SLICE_MS = 6;
let since = 0;

/** Give way to other work if this computation has run for a while; otherwise continue at once. */
export function breathe(): Promise<void> | void {
  if (!immediate) return;
  const now = performance.now();
  if (!since) { since = now; return; }
  if (now - since < SLICE_MS) return;
  return new Promise<void>((done) => immediate(() => { since = performance.now(); done(); }));
}
