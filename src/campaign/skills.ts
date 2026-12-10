// The Soul Mage's skill tree: Empowerment earned during a game buys perks that last for the rest of that game.
// Wellspring and Binder are three tiers each (each tier needs the one before it and replaces its bonus);
// the Gifts are single skills with no prerequisites.
export type SkillId = 'well1' | 'well2' | 'well3' | 'bind1' | 'bind2' | 'bind3' | 'traveler' | 'warbinding' | 'lucky' | 'huskSight' | 'fieldDeck';
export interface SkillDef { id: SkillId; branch: Branch; tier: 1 | 2 | 3; name: string; text: string; cost: number; icon: string }
export type Branch = 'Wellspring' | 'Binder' | 'Gifts';
export const BRANCHES: { id: Branch; text: string }[] = [
  { id: 'Wellspring', text: 'More soul energy at the start of every run.' },
  { id: 'Binder', text: 'Every binding costs less.' },
  { id: 'Gifts', text: 'Rare talents. Learn them in any order.' },
];

export const SKILLS: SkillDef[] = [
  { id: 'well1', branch: 'Wellspring', tier: 1, name: 'Deep Breath', text: '+2 soul energy each run.', cost: 1, icon: '✧' },
  { id: 'well2', branch: 'Wellspring', tier: 2, name: 'Wellspring', text: '+3 soul energy each run (replaces Deep Breath).', cost: 2, icon: '✦' },
  { id: 'well3', branch: 'Wellspring', tier: 3, name: 'Overflowing Soul', text: '+5 soul energy each run (replaces Wellspring).', cost: 4, icon: '❂' },
  { id: 'bind1', branch: 'Binder', tier: 1, name: 'Soul Chains', text: 'Binding costs 1 less (to a minimum of 1).', cost: 2, icon: '⛓' },
  { id: 'bind2', branch: 'Binder', tier: 2, name: 'Iron Chains', text: 'Binding costs 2 less (replaces Soul Chains).', cost: 3, icon: '⚖' },
  { id: 'bind3', branch: 'Binder', tier: 3, name: 'Master Binder', text: 'Binding costs 3 less (replaces Iron Chains).', cost: 5, icon: '☸' },
  { id: 'traveler', branch: 'Gifts', tier: 1, name: 'Traveler', text: 'Returning to an area you have visited this run is free; moving into a new area costs 1 less soul energy (at least 1).', cost: 3, icon: '➶' },
  { id: 'warbinding', branch: 'Gifts', tier: 1, name: 'War Binding', text: 'The first challenge wager you would lose each run is not paid.', cost: 3, icon: '⚔' },
  { id: 'huskSight', branch: 'Gifts', tier: 1, name: 'Husk Sight', text: 'See the deck of any husk you could battle before you challenge it.', cost: 1, icon: '👁' },
  { id: 'fieldDeck', branch: 'Gifts', tier: 1, name: 'Field Deck', text: 'Edit your deck freely while exploring the wilds.', cost: 1, icon: '✎' },
  { id: 'lucky', branch: 'Gifts', tier: 1, name: 'Lucky', text: 'Twice as lucky: every chance roll in the wilds is rolled twice and the better result kept.', cost: 4, icon: '☘' },
];
export const isSkill = (id: string): id is SkillId => SKILLS.some((s) => s.id === id);
export const getSkill = (id: SkillId) => SKILLS.find((s) => s.id === id)!;

/** Soul energy added at the start of each run by the Wellspring line (tiers replace each other). */
export const WELL_BONUS = [0, 2, 3, 5];
/** Binding discount from the Binder line (tiers replace each other). */
export const BIND_DISCOUNT = [0, 1, 2, 3];
/** What each skill cost before the rebalance: games saved under the old tree get these refunded and the skills cleared. */
export const OLD_SKILL_COSTS: Record<string, number> = { well1: 1, well2: 2, well3: 3, bind1: 1, bind2: 2, bind3: 3, seek1: 1, seek2: 2, seek3: 3 };

/** Can a player with these skills and points learn `id` now? Returns a reason if not. */
export function cannotLearn(id: SkillId, known: SkillId[], points: number): string | null {
  const s = getSkill(id);
  if (known.includes(id)) return 'Already learned.';
  const prev = SKILLS.find((x) => x.branch === s.branch && x.tier === s.tier - 1);
  if (prev && !known.includes(prev.id)) return `Learn ${prev.name} first.`;
  if (points < s.cost) return `Needs ${s.cost} empowerment${s.cost > 1 ? 's' : ''}.`;
  return null;
}

/** Empowerment per copy already owned when conjuring another: rares (the cards packs call "Rare!") cost three times as much. */
export const CONJURE_STEP = { normal: 1, rare: 3 };
/** Empowerment needed to conjure another copy of a card: 1 per copy you already own, or 3 for a rare (2nd copy 3, 3rd 6…). */
export const conjureCost = (owned: number, rare = false) => Math.max(1, owned) * (rare ? CONJURE_STEP.rare : CONJURE_STEP.normal);
