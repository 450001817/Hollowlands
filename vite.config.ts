import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** A short hash of every card render in public/cards, keyed "Region/Id": card URLs carry it, so reprints aren't cached. */
function cardVersions(): Record<string, string> {
  const dir = path.resolve(__dirname, 'public/cards'), out: Record<string, string> = {};
  for (const region of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!region.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(dir, region.name))) {
      if (!f.endsWith('.png')) continue;
      out[`${region.name}/${f.slice(0, -4)}`] = createHash('sha1').update(fs.readFileSync(path.join(dir, region.name, f))).digest('hex').slice(0, 8);
    }
  }
  return out;
}

/** One hash of the whole character kit (public/chars): its URLs carry it, so new hair, faces and robes aren't cached. */
function charsVersion(): string {
  const h = createHash('sha1');
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p); else h.update(e.name).update(fs.readFileSync(p));
    }
  };
  const dir = path.resolve(__dirname, 'public/chars');
  if (fs.existsSync(dir)) walk(dir);
  return h.digest('hex').slice(0, 8);
}

// base: './' so the production build in dist/ works when opened from any folder.
// In development, /ws (online play), /api and /auth (accounts) are passed through to the game server (npm run server, port 8787).
export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __CARD_VERSIONS__: JSON.stringify(cardVersions()), __CHARS_VERSION__: JSON.stringify(charsVersion()) },
  server: { proxy: { '/ws': { target: 'ws://localhost:8787', ws: true }, '/api': { target: 'http://localhost:8787', changeOrigin: false }, '/auth': { target: 'http://localhost:8787', changeOrigin: false } } },
});
