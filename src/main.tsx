import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './styles.css';
import './themes.css';

import { initAccount } from './net/account';

// Signed in or not decides where the player's cards and decks are read from, so find out before the game draws.
void initAccount().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
