import { useState } from 'react';

interface Found { id: string; name: string; created: number; devTest: boolean; admin: boolean; cards: number }

/**
 * Admins only: find a player by name and switch dev test mode on or off for them. In dev test mode an account builds
 * and plays constructed decks from the entire card pool (to test the metagame); its real collection is kept as it was.
 */
export function DevTools() {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const search = async () => {
    setError(null);
    try {
      const r = await fetch(`api/admin/find?q=${encodeURIComponent(q.trim())}`);
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? 'The search failed.');
      setFound(body.accounts);
    } catch (e) { setError((e as Error).message); }
  };
  const toggle = async (f: Found) => {
    setBusy(f.id); setError(null);
    try {
      const r = await fetch('api/admin/devtest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: f.id, on: !f.devTest }) });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error ?? 'That did not work.');
      setFound((list) => list?.map((x) => (x.id === f.id ? { ...x, devTest: body.devTest } : x)) ?? null);
    } catch (e) { setError((e as Error).message); }
    setBusy(null);
  };

  return (
    <div className="page setup single">
      <div className="setup-card panel dev-tools">
        <h1>Dev tools</h1>
        <p className="muted">Dev test mode unlocks the entire card pool for an account (3 copies of every constructed card, 1 of each Legendary), so testers can build decks and play constructed duels against each other without collecting through packs. Their real collection is kept as it was and comes back when it's switched off. It applies at once, even to players online right now.</p>
        <label className="field">Player name
          <div className="join-inputs">
            <input value={q} placeholder="Their Soul Mage's name" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && q.trim()) void search(); }} />
            <button className="btn" disabled={!q.trim()} onClick={() => void search()}>Find</button>
          </div>
        </label>
        {error && <p className="bad">{error}</p>}
        {found && !found.length && <p className="muted">No signed-in player has a name like that. (Players appear here once they've signed in with Google and made their Soul Mage.)</p>}
        {found && found.length > 0 && (
          <ul className="dev-results">
            {found.map((f) => (
              <li key={f.id}>
                <span className="dev-name">{f.name}{f.admin ? ' ★' : ''}</span>
                <span className="muted small">joined {new Date(f.created).toLocaleDateString()} · {f.cards} cards earned · id {f.id.slice(0, 6)}</span>
                <span className={f.devTest ? 'gold' : 'muted'}>{f.devTest ? 'Dev test mode' : 'Normal'}</span>
                <button className={`btn small ${f.devTest ? 'ghost' : 'primary'}`} disabled={busy === f.id} onClick={() => void toggle(f)}>{f.devTest ? 'Turn off' : 'Turn on'}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
