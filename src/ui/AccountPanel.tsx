import { useEffect, useRef, useState } from 'react';
import { googleClientId, inAppBrowser, renderGoogleButton, signOut, useAccount } from '../net/account';

/**
 * Signing in, on the main menu. Signed in, your cards, decks and games are kept on your account on the server, on any
 * device; signed out, they stay in this browser.
 */
export function AccountPanel() {
  const me = useAccount();
  const btn = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!me && btn.current && googleClientId() && !inAppBrowser()) renderGoogleButton(btn.current, setError).catch((e: Error) => setError(e.message));
  }, [me]);
  if (!googleClientId()) return null; // sign-in isn't set up on this server

  if (me) {
    return (
      <div className="account-panel">
        <span className="account-state">◈ Signed in: your cards and games are kept on your account.</span>
        {me.devTest && <span className="dev-badge small">Dev test mode: the whole card pool is unlocked for deck building and duels.</span>}
        <button className="btn small ghost" onClick={() => void signOut()}>Sign out</button>
      </div>
    );
  }
  return (
    <div className="account-panel">
      <span className="account-state muted">Sign in to keep your cards and games on any device, and to play your own decks online.</span>
      {inAppBrowser()
        ? <span className="small bad">Google won't sign you in inside this app. Open the game in your browser to sign in.</span>
        : <div ref={btn} className="google-button" />}
      {error && <span className="small bad">{error}</span>}
    </div>
  );
}
