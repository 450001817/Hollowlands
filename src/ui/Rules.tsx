import { DECK_SIZE, MAX_COPIES } from '../game/decks';
import { Game, WIN_POINTS } from '../game/engine';
/** How to play, in brief: on the duel setup screen and behind the ? button in every match. */
export function RulesPanel() {
  return (
    <div className="rules panel">
      <h2>How a turn works</h2>
      <ol>
        <li><b>Draw</b> until you have 5 cards in hand. Spells still in your hand at the end of a turn move to your <b>Spell Pool</b>, a second hand you can cast from any time.</li>
        <li><b>Cast</b> any number of spells by spending <b>souls</b>. Souls come from your husks that have died: each becomes a Lingering Soul worth its purple gem. A husk with no soul (a gem of 0) goes straight to Purgatory instead.</li>
        <li><b>Move</b> one husk 1 space forward, back or sideways, or use its <b>Command</b>. Moving onto an ally swaps places; onto an enemy starts a <b>Battle</b>.</li>
        <li><b>Summon</b> one husk from your hand onto an empty space in your back row.</li>
      </ol>
      <h2>Battles</h2>
      <p>The attacker may cast one Battle Spell, then the defender may. Each husk deals its Power as damage to the other, added to any damage it already took this turn (from spells): a husk dies once its total damage reaches its Power. So the lower Power dies, both die on a tie, and a wounded winner can die too. If only the defender dies, the attacker takes its space.</p>
      <h2>Winning</h2>
      <p>Move a husk forward off the enemy's back row into the Kill Zone {WIN_POINTS === 1 ? 'to win the game' : `to score (${WIN_POINTS} points wins)`}. Decks are shuffled at the start and never again: once your deck runs out you stop drawing.</p>
      <h2>Home ground</h2>
      <p>A battle in the wilds is fought in that region: husks from there fight at +{Game.HOME_BONUS} Power, on both sides. Champion duels and constructed matches are neutral ground, with no bonus.</p>
      <p className="muted small">A husk dies once the damage on it reaches its Power. Damage heals at the end of every turn. Decks are {DECK_SIZE} cards, max {MAX_COPIES} copies each (Legendaries: 1). In a match: E ends your turn, N skips to the next phase, Esc cancels.</p>
    </div>
  );
}
