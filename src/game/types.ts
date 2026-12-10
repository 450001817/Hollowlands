import type { Game } from './engine';

export type Region = 'Basics' | 'Bloodflats' | 'DarkForest' | 'Peaks' | 'Vast';
export type PlayerId = 0 | 1;
export type Keyword = 'horde' | 'rush' | 'nimble' | 'stealth' | 'allure' | 'nullify' | 'cannibalize';

/** Board coordinates. r=0 is the top row (player 1's back row), r=2 the bottom (player 0's back row).
 *  r=-1 / r=3 are the Kill Zones (only ever used as a move destination). */
export interface Pos { r: number; c: number }

/** A physical card. `faceDown` is only used in Purgatory (Drowned cards). */
export interface Inst { iid: number; cardId: string; faceDown?: boolean }

export interface Attachment { iid: number; cardId: string; owner: PlayerId; kind: 'freeze' | 'vines'; expiresTurn?: number }

/** A creature (or Horde stack) on the board. The top of `stack` (last element) is the active card. */
export interface Unit {
  uid: number;
  owner: PlayerId;
  pos: Pos;
  stack: Inst[];
  damage: number;
  buff: number;
  faceDown: boolean;
  /** Summoned face-down: it counts as "summoned" when flipped. */
  summonedFaceDown: boolean;
  attachments: Attachment[];
  noMoveTurn?: number;
  /** Power that lasts until the end of the current turn (The Hag of the Murk). */
  turnBuff?: number;
}

export interface PlayerState {
  name: string;
  deck: Inst[]; // last element = top of deck
  hand: Inst[];
  /** Spell Pool: a second hand. Spells left in hand move here at the end of each turn. */
  spells: Inst[];
  purgatory: Inst[];
  souls: Inst[]; // Lingering Souls
  banished: Inst[];
  tempSouls: number;
  spellDiscount: number;
  points: number;
  /** Spells this player has cast during the current turn (either player's turn). */
  castThisTurn: number;
}

export interface BattleState {
  attacker: number;
  defender: number;
  from: Pos;
  at: Pos;
  mods: Record<number, number>;
  locked: Record<number, number> | null;
  silenced: number[];
  revealed: number[];
  ended: boolean;
  resummon: [boolean, boolean];
  drownIfKilled: number[];
  /** What each spell cast in this battle changed about it, so Null Magic can take it back. */
  spellEffects?: BattleSpellEffect[];
  /** Null Magic was cast: no other spell can be cast for the rest of this battle. */
  nulled?: boolean;
}
/** The part of a battle one spell changed (Power, Silence, locked Power, Resummon, Drown, damage to the husks). */
export interface BattleSpellEffect {
  mods: Record<number, number>;
  damage: Record<number, number>;
  silenced: number[];
  drown: number[];
  locked?: { before: Record<number, number> | null };
  resummon?: [boolean, boolean];
}

export type Phase = 'cast' | 'move' | 'summon' | 'end';

export interface GameState {
  players: [PlayerState, PlayerState];
  units: Unit[];
  nextId: number;
  rng: number;
  first: PlayerId;
  active: PlayerId;
  turn: number;
  phase: Phase;
  moved: boolean;
  summoned: boolean;
  deathsThisTurn: number;
  battle: BattleState | null;
  winner: PlayerId | 'draw' | null;
  /** Per player: shuffle Purgatory back in when the deck runs out (overrides RECYCLE_PURGATORY). */
  recycle?: [boolean, boolean];
  log: string[];
  /** A fingerprint of the position at the start of each recent turn (to spot a game going round in circles). */
  history?: string[];
  /** The last turn something died or scored. */
  lastProgressTurn?: number;
  /** Where the battle is fought ('Basics' is the Acropolis): creatures from there fight at +1 Power. */
  arena?: Region;
}

/** Hint for the bot about what a choice is for. */
export type Intent = 'harm' | 'help' | 'sacrifice' | 'discard' | 'take' | 'best' | 'none' | 'own' | 'forward' | 'swap';

export type Choice =
  | { kind: 'yesno'; text: string }
  | { kind: 'unit'; text: string; options: number[]; optional?: boolean; intent?: Intent; /** 'swap': the husk trading places. */ from?: number }
  | { kind: 'units'; text: string; options: number[]; min: number; max: number; intent?: Intent }
  | { kind: 'space'; text: string; options: Pos[]; optional?: boolean; intent?: Intent }
  | { kind: 'cards'; text: string; options: Inst[]; min: number; max: number; intent?: Intent }
  | { kind: 'option'; text: string; options: string[]; optional?: boolean }
  | { kind: 'battleSpell'; text: string; options: number[] };

/** Visual events for the UI. Not part of GameState (never cloned into bot simulations). */
export type Fx =
  | { id: number; kind: 'cast'; p: PlayerId; cardId: string; targets: number[] }
  | { id: number; kind: 'power'; uid: number; delta: number; label?: string }
  | { id: number; kind: 'damage'; uid: number; amount: number }
  | { id: number; kind: 'flash'; title: string; text: string }
  | { id: number; kind: 'battle'; bid: number; stage: 'start' | 'resolve'; att: BattleSide; def: BattleSide; outcome?: BattleOutcome }
  | { id: number; kind: 'death'; uid: number; cardId: string; pos: Pos; drowned: boolean }
  /** A husk crossed into the Kill Zone: `p` scored against the other player. */
  | { id: number; kind: 'breach'; p: PlayerId; cardId: string; col: number };

/** A combatant as shown on the battle stage. */
export interface BattleSide { uid: number; cardId: string; owner: PlayerId; power: number }
/** 'att' = attacker wins, 'def' = defender wins, 'both' = both die, 'ended' = battle cancelled (Rebuke etc.). */
export type BattleOutcome = 'att' | 'def' | 'both' | 'ended';
export type FxInput = Fx extends infer F ? (F extends { id: number } ? Omit<F, 'id'> : never) : never;

export interface Agent {
  choose(g: Game, p: PlayerId, c: Choice): Promise<any>;
}

export type TargetSpec =
  // conditional: the filter reads what a face-down husk hides (its Power, its card), so an enemy's Stealthed husk can't
  // be chosen: the caster can't know whether it qualifies (Smite the Mighty).
  | { kind: 'unit'; text: string; filter?: (g: Game, p: PlayerId, u: Unit) => boolean; conditional?: boolean; intent?: Intent }
  | { kind: 'line' };

export interface SpellCtx { keep: boolean }

export interface CardDef {
  id: string;
  name: string;
  region: Region;
  type: 'creature' | 'spell' | 'starter';
  img: string;
  text: string;
  /** How the card was adapted for constructed play, if its text references deckbuilding systems. */
  note?: string;

  // creatures
  power?: number;
  souls?: number;
  kw?: Partial<Record<Keyword, boolean>>;
  cantMove?: boolean;
  /** Can move, but never onto an enemy (it never starts a battle). */
  noAttack?: boolean;
  cantCommand?: boolean;
  /** Horde: may also be summoned onto a matching Horde in any space, not only the back row. */
  hordeAnywhere?: boolean;
  backRowOnly?: boolean;
  diagonalCommand?: boolean; // Roc
  revive?: boolean; // "If this creature would die, you may summon it instead"
  spellDiscount?: number; // Djinn
  /** How much less a spell costs its controller while this creature is in play (Fae). */
  spellCostMod?: (g: Game, src: Unit, d: CardDef) => number;
  /** After its controller casts a spell (Fae). */
  onAllyCast?: (g: Game, src: Unit, d: CardDef) => Promise<void>;
  /** Its controller may cast spells from Purgatory; they are Drowned afterwards (Mist Fae). */
  castFromPurgatory?: boolean;
  /** Always the top card of its Horde stack (Goblin Lord). */
  hordeTop?: boolean;
  passengers?: 'allAdjacent' | 'oneUndead';
  powerMod?: (g: Game, u: Unit) => number;
  aura?: (g: Game, src: Unit, target: Unit) => number;
  blocksMove?: (g: Game, src: Unit, mover: Unit) => boolean;
  grantsRush?: (g: Game, src: Unit, target: Unit) => boolean;
  stripsLane?: boolean; // Lightkeeper
  onSummon?: (g: Game, u: Unit) => Promise<void>;
  onAllySummon?: (g: Game, src: Unit, summoned: Unit) => Promise<void>;
  onAllyReveal?: (g: Game, src: Unit, revealed: Unit) => Promise<void>;
  onAllyCannibalize?: (g: Game, src: Unit) => Promise<void>;
  onDeath?: (g: Game, owner: PlayerId, inst: Inst) => Promise<void>;
  onBattle?: (g: Game, u: Unit) => Promise<void>;
  afterBattle?: (g: Game, u: Unit, killedEnemy: boolean) => Promise<void>;
  onAmbush?: (g: Game, u: Unit) => Promise<void>;
  onBloodlust?: (g: Game, u: Unit) => Promise<void>;
  purgatoryBloodlust?: boolean; // Vampire Deathlord
  /** Bloodlust from hand: when an enemy husk dies, it may be summoned from its owner's hand (Vampire Spawn). */
  handOnBloodlust?: boolean;
  /** Condemned (sent to Purgatory) the moment it is drawn (Azhog). */
  condemnOnDraw?: boolean;
  /** While in play, every husk that dies goes to this card's controller's Lingering Souls (Oubolith). */
  reapsSouls?: boolean;
  /** An extra price to summon it at all: `can` gates every summon, `pay` is carried out first (Krusc, Levianeoth). */
  summonReq?: {
    can: (g: Game, p: PlayerId, self: Inst) => boolean;
    pay: (g: Game, p: PlayerId, self: Inst) => Promise<void>;
    /** Where it may be summoned, if not the usual empty back-row spaces (Krusc: onto the husks it will kill). */
    spaces?: (g: Game, p: PlayerId) => Pos[];
  };
  /** Legendary: one of a kind. Found only on a region's summit (tier 3), never in packs or drafts. */
  legendary?: boolean;
  /** Most copies allowed in a constructed deck (default MAX_COPIES). */
  maxCopies?: number;
  onFriendlyDeath?: (g: Game, u: Unit) => Promise<void>;
  onAnyDrown?: (g: Game, u: Unit) => Promise<void>;
  onTurnStart?: (g: Game, u: Unit) => Promise<void>;
  /** At the start of every turn, either player's (Fae Matron). */
  onAnyTurnStart?: (g: Game, u: Unit) => Promise<void>;
  onTurnEnd?: (g: Game, u: Unit) => Promise<void>;
  afterDraw?: (g: Game, u: Unit) => Promise<void>;
  drownsVictims?: boolean; // Famished Sirens
  command?: { text: string; can: (g: Game, u: Unit) => boolean; run: (g: Game, u: Unit) => Promise<void> };

  // spells
  cost?: number;
  battle?: boolean;
  /** Shown as a banner when cast: the extra action this spell grants beyond the standard rules. */
  flash?: string;
  /** Null Magic: what it does to the battle isn't itself a spell effect it could cancel. */
  nullsBattle?: boolean;
  /** Which creatures to mark as targets when this spell is cast (unit/line targets are marked automatically). */
  hits?: 'all' | 'own' | 'enemy' | 'attacker';
  target?: TargetSpec;
  canCast?: (g: Game, p: PlayerId) => boolean;
  resolve?: (g: Game, p: PlayerId, target: any, inst: Inst, ctx: SpellCtx) => Promise<void>;
}
