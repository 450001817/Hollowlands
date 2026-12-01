import { useEffect, useState } from 'react';
import { isMuted, onSoundChange, setMuted } from './sound';

/** A small speaker in the corner of every screen: sound on or off (remembered). */
export function SoundToggle() {
  const [muted, setM] = useState(isMuted());
  useEffect(() => onSoundChange(() => setM(isMuted())), []);
  return (
    <button className={`sound-toggle${muted ? ' muted' : ''}`} onClick={() => setMuted(!muted)} title={muted ? 'Sound off: click to turn it on' : 'Sound on: click to mute'} aria-label={muted ? 'Turn sound on' : 'Mute sound'}>
      <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden><path d="M2 6h3l4-3v10l-4-3H2z" fill="currentColor" />{muted
        ? <path d="M11 6l4 4M15 6l-4 4" stroke="currentColor" strokeWidth="1.6" />
        : <path d="M11 5.5q2 2.5 0 5M12.8 4q3.2 4 0 8" stroke="currentColor" strokeWidth="1.4" fill="none" />}</svg>
    </button>
  );
}
