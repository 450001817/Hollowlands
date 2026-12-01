import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' so the production build in dist/ works when opened from any folder.
// In development, /ws (online play) is passed through to the game server (npm run server, port 8787).
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { proxy: { '/ws': { target: 'ws://localhost:8787', ws: true } } },
});
