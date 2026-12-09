// Card database for Hollowlands. Stats and text are transcribed from the rendered cards in ../Prototype.
// Effects marked with a `note` were adapted for play; the old deckbuilding mechanics (Bind, Wilderness Regions) were reworked.
import { GameOver, backRow, dist, fwd, inBoard, other, scoreRow } from './engine';
import type { Game } from './engine';
import type { CardDef, Inst, PlayerId, Region, Unit } from './types';

export const REGION_NAMES: Record<Region, string> = {
  Basics: 'The Acropolis',
  Bloodflats: 'The Bloodflats',
  DarkForest: 'The Dark Forest',
  Peaks: 'The Frozen Peaks',
  Vast: 'The Vast',
};


// Card renders are cached by browsers for a week, so each image's URL carries a hash of its file (filled in by
// vite.config.ts at build time): a reprinted card gets a new URL and is fetched fresh. The server bundle has no hashes.
declare const __CARD_VERSIONS__: Record<string, string> | undefined;
const VERSIONS: Record<string, string> = typeof __CARD_VERSIONS__ === 'undefined' ? {} : __CARD_VERSIONS__;
const cardImg = (region: Region, id: string) => { const v = VERSIONS[`${region}/${id}`]; return `cards/${region}/${id}.png${v ? `?v=${v}` : ''}`; };

type Extra = Partial<CardDef>;
const cr = (region: Region, id: string, name: string, power: number, souls: number, text: string, x: Extra = {}): CardDef =>
  ({ id, name, region, type: 'creature', img: cardImg(region, id), power, souls, text, ...x });
const sp = (region: Region, id: string, name: string, cost: number, text: string, x: Extra = {}): CardDef =>
  ({ id, name, region, type: 'spell', img: cardImg(region, id), cost, text, ...x });
const starter = (id: string, name: string, souls: number, text: string): CardDef =>
  ({ id, name, region: 'Basics', type: 'starter', img: cardImg('Basics', id), souls, text, note: 'Deckbuilding starter card — not legal in constructed decks.' });

const own = (_g: unknown, p: PlayerId, u: Unit) => u.owner === p;
/**
 * Tidal Wave / Levianeoth: move husks 1 space toward `toward`'s side, front-most first. A husk of the other player
 * pushed off the far edge crosses into its Kill Zone; one blocked by an ally, Allure or a status stays put.
 */
async function pushToward(g: Game, toward: PlayerId, movers: Unit[]) {
  const dr = toward === 0 ? 1 : -1;
  for (const u of [...movers].sort((a, b) => (b.pos.r - a.pos.r) * dr)) {
    if (!g.alive(u) || !g.canMoveUnit(u)) continue;
    const dest = { r: u.pos.r + dr, c: u.pos.c };
    if (!inBoard(dest) && dest.r !== scoreRow(u.owner)) continue;
    if (!g.allureOk(u, u.pos, dest)) continue;
    const occ = g.unitAt(dest);
    if (occ && occ.owner === u.owner) continue;
    await g.performMove(u, dest);
    await g.beat(0.5);
  }
}
/** Krusc: p's husks standing in their own back row. */
const backRowHusks = (g: Game, p: PlayerId) => g.unitsOf(p).filter((u) => u.pos.r === backRow(p));
/** Levianeoth: face-up cards in p's Purgatory it could Drown (not itself). */
const drownable = (g: Game, p: PlayerId, self: Inst) => g.pl(p).purgatory.filter((i) => !i.faceDown && i.iid !== self.iid);
/** Emergence: face-up husks in either player's Purgatory or Lingering Souls that p could summon. */
const emergenceOptions = (g: Game, p: PlayerId) =>
  g.s.players.flatMap((pl) => [...pl.purgatory, ...pl.souls]).filter((i) => !i.faceDown && g.def(i).type === 'creature' && g.summonSpaces(p, i).length > 0);

export const CARDS: CardDef[] = [
  // ───────────── The Acropolis (Basics) ─────────────
  cr('Basics', 'Basilisk', 'Basilisk', 3, 1, 'Other husks in front of this card in the same lane cannot move.', {
    blocksMove: (_g, src, m) => m.pos.c === src.pos.c && (m.pos.r - src.pos.r) * fwd(src.owner) > 0,
  }),
  cr('Basics', 'CavernWarg', 'Warg', 2, 1, 'Rush.', { kw: { rush: true } }),
  cr('Basics', 'Djinn', 'Djinn', 4, 0, 'Nimble. Your spells cost 2 less souls.', { kw: { nimble: true }, spellDiscount: 2 }),
  cr('Basics', 'Drake', 'Drake', 5, 1, '"A hulking mass of scales and fangs."'),
  cr('Basics', 'FaeFairy', 'Fae Fairy', 0, 3, 'Allure. Nimble. The first spell you cast each turn costs 1 less.', {
    kw: { allure: true, nimble: true },
    spellCostMod: (g, src) => (g.pl(src.owner).castThisTurn === 0 ? 1 : 0),
  }),
  cr('Basics', 'FaeMatron', 'Fae Matron', 3, 3, 'Nimble. At the end of each turn, swap the position of this and any other husk.', {
    kw: { nimble: true },
    note: "Every turn's end, yours and your opponent's: pick any other husk in play, yours or an enemy's, and the two trade places. It's a swap, not a move, so frozen and immovable husks can be swapped too.",
    onTurnEnd: async (g, u) => {
      const opts = g.s.units.filter((x) => x !== u);
      if (!opts.length) return;
      const x = g.unit(await g.choose(u.owner, { kind: 'unit', text: 'Fae Matron: swap places with another husk', options: opts.map((o) => o.uid), intent: 'swap', from: u.uid })) ?? opts[0];
      const tmp = u.pos; u.pos = x.pos; x.pos = tmp;
      g.flash('Fae Matron', `Swaps places with ${g.unitName(x)}`);
      await g.checkStatics();
    },
  }),
  cr('Basics', 'FaePixie', 'Fae Pixie', 1, 2, 'Rush. Summon: Return a spell from your Purgatory to your Spell Pool.', {
    kw: { rush: true },
    onSummon: async (g, u) => {
      const opts = g.purgatorySpells(u.owner);
      if (!opts.length) return;
      const ids: number[] = await g.choose(u.owner, { kind: 'cards', text: 'Fae Pixie: return a spell from Purgatory to your Spell Pool', options: opts, min: 1, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]);
      if (!i) return;
      g.removeFrom(g.pl(u.owner).purgatory, i);
      g.pl(u.owner).spells.push(i);
      g.flash('Fae Pixie', `Returns ${g.def(i).name} to the Spell Pool`);
      g.log(`Fae Pixie returns ${g.def(i).name} to the Spell Pool.`);
    },
  }),
  cr('Basics', 'FaeSprite', 'Fae Sprite', 1, 2, 'Nimble. Death: Cast a spell costing 3 or less from your hand or Spell Pool for free.', {
    kw: { nimble: true },
    onDeath: (g, p) => g.castFromAbility(p, (d) => (d.cost ?? 0) <= 3, 'Fae Sprite'),
  }),
  cr('Basics', 'FaeUnicorn', 'Unicorn', 0, 4, 'Allure. Cannot move out of your back row.', { kw: { allure: true }, backRowOnly: true }),
  cr('Basics', 'Gargoyle', 'Gargoyle', 6, 1, 'Cannot be chosen to move during the movement phase.', { cantCommand: true }),
  cr('Basics', 'GoblinCultist', 'Goblin Cultist', 0, 2, 'Horde. Summon: you may summon another Goblin card from your hand.', {
    kw: { horde: true },
    onSummon: async (g, u) => {
      const p = u.owner;
      const opts = g.hand(p).filter((i) => g.def(i).type === 'creature' && g.def(i).name.includes('Goblin') && g.summonSpaces(p, i).length);
      if (!opts.length) return;
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Goblin Cultist: summon another Goblin from your hand?', options: opts, min: 0, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]);
      if (i) { g.flash('Goblin Cultist', 'Extra Goblin summon'); await g.effectSummon(p, i, g.hand(p)); }
    },
  }),
  cr('Basics', 'GoblinLord', 'Goblin Lord', 4, 3, 'Horde. Goblin Lord is always the top card of its Horde.', { kw: { horde: true }, hordeTop: true }),
  cr('Basics', 'GoblinMage', 'Goblin Mage', 0, 1, 'Horde. Summon: Cast a spell costing 3 or less from your hand or Spell Pool for free.', {
    kw: { horde: true },
    onSummon: (g, u) => g.castFromAbility(u.owner, (d) => (d.cost ?? 0) <= 3, 'Goblin Mage'),
  }),
  cr('Basics', 'GoblinWarrior', 'Goblin Warrior', 2, 1, 'Horde.', { kw: { horde: true } }),
  cr('Basics', 'Homunculus', 'Homunculus', 0, 0, 'This husk has +1 Power for each of your souls.', {
    powerMod: (g, u) => g.availableSouls(u.owner),
  }),
  cr('Basics', 'Ogre', 'Ogre', 4, 2, '"As angry as it is big."'),
  cr('Basics', 'SkeletonWarrior', 'Undead Skeleton', 1, 0, 'Horde. If this husk would die, you may summon it instead.', { kw: { horde: true }, revive: true }),
  cr('Basics', 'Thrull', 'Thrull', 3, 3, '"Created entirely to steal souls."'),
  cr('Basics', 'UndeadSeeker', 'Undead Seeker', 1, 2, 'Death: Target opponent Condemns a card from their hand.', {
    onDeath: (g, p) => g.condemnFromHand(other(p), other(p), 1),
  }),
  cr('Basics', 'Vashnu', 'Vashnu', 4, 3, 'Summon: Kill one of your husks.', { onSummon: async (g, u) => { await g.sacrifice(u.owner, 'Vashnu'); } }),
  cr('Basics', 'Wrath', 'Wrath', 9, 0, 'At the start of your turn, kill another husk you own if you can.', {
    onTurnStart: async (g, u) => {
      const others = g.unitsOf(u.owner).filter((x) => x !== u);
      if (!others.length) return;
      const t = g.unit(await g.choose(u.owner, { kind: 'unit', text: 'Wrath: kill another of your husks', options: others.map((x) => x.uid), intent: 'sacrifice' })) ?? others[0];
      await g.kill(t);
    },
  }),
  cr('Basics', 'Zombie', 'Undead Zombie', 3, 0, 'If this husk would die, you may summon it instead.', { revive: true }),

  sp('Basics', 'AstralAwakening', 'Astral Awakening', 1, 'Draw 2 cards.', { resolve: (g, p) => g.draw(p, 2) }),
  sp('Basics', 'Battle', 'Ignite', 1, "Raise your husk's power by 2 for this battle.", { battle: true, resolve: async (g, p) => g.battleMod(p, 2, 'Ignite') }),
  sp('Basics', 'Empower', 'Empower', 3, "Double your husk's power for this battle.", {
    battle: true,
    resolve: async (g, p) => { const u = g.combatant(p); if (u) g.battleMod(p, Math.max(0, g.power(u)), 'Empower'); },
  }),
  sp('Basics', 'Fevor', 'Fevor', 6, 'All of your husks move foward 1 space.', { flash: 'All your husks advance', hits: 'own',
    resolve: async (g, p) => {
      const f = fwd(p);
      const order = g.unitsOf(p).sort((a, b) => (b.pos.r - a.pos.r) * f);
      for (const u of order) {
        if (!g.alive(u) || !g.canMoveUnit(u)) continue;
        const dest = { r: u.pos.r + f, c: u.pos.c };
        if (!inBoard(dest) && dest.r !== scoreRow(p)) continue;
        if (!g.allureOk(u, u.pos, dest)) continue;
        const occ = g.unitAt(dest);
        if (occ && occ.owner === p) continue;
        await g.performMove(u, dest);
        await g.beat(0.5);
      }
    },
  }),
  sp('Basics', 'FireBlast', 'Fire Blast', 4, 'Distribute up to 7 total damage between any adjacent husks.', {
    target: { kind: 'unit', text: 'choose the husk at the centre of the blast' },
    resolve: async (g, p, uid) => {
      const center = g.unit(uid);
      if (!center) return;
      const group = [center, ...g.adjacentUnits(center.pos).filter((u) => !g.hasKw(u, 'nullify'))];
      const assigned = new Map<number, number>();
      for (let left = 7; left > 0; left--) {
        const pick = await g.choose(p, { kind: 'unit', text: `Fire Blast: assign 1 damage (${left} left) — or finish`, options: group.map((u) => u.uid), optional: true, intent: 'harm' });
        if (pick == null) break;
        assigned.set(pick, (assigned.get(pick) ?? 0) + 1);
      }
      for (const [id, n] of assigned) { const u = g.unit(id); if (u) await g.damage(u, n); }
    },
  }),
  sp('Basics', 'Freeze', 'Freeze', 3, 'Place this card over target husk, it cannot move.', {
    target: { kind: 'unit', text: 'choose a husk to Freeze' },
    resolve: async (g, p, uid, inst, ctx) => { g.attach(uid, inst, p, 'freeze'); ctx.keep = true; },
  }),
  sp('Basics', 'LightningStrike', 'Lightning Strike', 2, 'Target husk suffers 4 damage.', {
    target: { kind: 'unit', text: 'choose a husk to strike' },
    resolve: async (g, _p, uid) => { const u = g.unit(uid); if (u) await g.damage(u, 4); },
  }),
  sp('Basics', 'Meteor', 'Meteor', 7, 'All husks suffer 9 damage.', { hits: 'all',
    resolve: async (g) => { for (const u of [...g.s.units]) await g.damage(u, 9); },
  }),
  sp('Basics', 'MindSeize', 'Mind Seize', 1, "Look at target players hand, they must condemn a card of your choice.", {
    canCast: (g, p) => g.hand(other(p)).length > 0,
    resolve: (g, p) => g.condemnFromHand(p, other(p), 1),
  }),
  sp('Basics', 'Portal', 'Portal', 4, 'Immediately place target husk you own onto any empty space. It cannot move this turn.', { flash: 'Teleports a husk',
    target: { kind: 'unit', text: 'choose one of your husks', filter: own, intent: 'own' },
    resolve: async (g, p, uid) => {
      const u = g.unit(uid);
      if (!u) return;
      const spaces = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (!g.unitAt({ r, c })) spaces.push({ r, c });
      if (!spaces.length) return;
      const x = await g.choose(p, { kind: 'space', text: 'Portal: choose an empty space', options: spaces, intent: 'forward' });
      u.pos = { ...x };
      u.noMoveTurn = g.s.turn;
    },
  }),
  sp('Basics', 'Rebuke', 'Rebuke', 0, 'End a Battle against an attacker with 6 or less Power. Return it to its previous space.', {
    flash: 'Ends the battle', hits: 'attacker', battle: true,
    canCast: (g) => { const b = g.s.battle; const a = b && g.unit(b.attacker); return !!a && g.power(a) <= 6; },
    resolve: async (g) => g.endBattle(),
  }),
  sp('Basics', 'SmiteTheMighty', 'Smite the Mighty', 2, 'Kill target husk with 5 or greater Power.', {
    target: { kind: 'unit', text: 'choose a husk with 5+ Power', filter: (g, _p, u) => g.power(u) >= 5, conditional: true },
    note: "Can't target an enemy's Stealthed husk: its Power is hidden.",
    resolve: async (g, _p, uid) => { const u = g.unit(uid); if (u) await g.kill(u); },
  }),
  sp('Basics', 'SoulHarvest', 'Soul Harvest', 0, 'Kill one of your husks. Gain 2 additional souls until the end of the turn.', { flash: '+2 souls this turn',
    canCast: (g, p) => g.unitsOf(p).length > 0,
    resolve: async (g, p) => { await g.sacrifice(p, 'Soul Harvest'); g.pl(p).tempSouls += 2; },
  }),
  sp('Basics', 'SurgeSummon', 'Surge Summon', 3, 'Immediately summon a husk from your hand.', { flash: 'Extra summon this turn',
    canCast: (g, p) => g.hand(p).some((i) => g.summonSpaces(p, i).length > 0),
    resolve: async (g, p) => {
      const opts = g.hand(p).filter((i) => g.summonSpaces(p, i).length > 0);
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Surge Summon: choose a husk to summon', options: opts, min: 1, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]) ?? opts[0];
      if (i) await g.effectSummon(p, i, g.hand(p));
    },
  }),
  sp('Basics', 'Swiftness', 'Swiftness', 4, 'Immediately move a husk you own.', { flash: 'Extra move this turn',
    target: { kind: 'unit', text: 'choose one of your husks to move', filter: (g, p, u) => u.owner === p && g.moveOptions(u).length > 0, intent: 'own' },
    resolve: async (g, p, uid) => {
      const u = g.unit(uid);
      if (!u) return;
      const opts = g.moveOptions(u);
      if (!opts.length) return;
      const x = await g.choose(p, { kind: 'space', text: `Swiftness: move ${g.topDef(u).name}`, options: opts, intent: 'forward' });
      await g.doMove(u, x, false);
    },
  }),

  starter('MagicalSoul', 'Magical Soul', 0, 'During the Bind phase, you may Exile this card to Lure any spell card for free.'),
  starter('MonstrousSoul', 'Monstrous Soul', 0, 'During the Bind phase, you may Exile this card to Lure any husk card for free.'),
  starter('PureSoul', 'Pure Soul', 1, '"The concentrated essence of your own soul."'),
  starter('SoulAsh', 'Soul Ash', 0, 'At the end of your turn, exile this card from your hand.'),

  // ───────────── The Bloodflats ─────────────
  cr('Bloodflats', 'BludHerald', 'Blud Herald', 0, 3, 'You may kill this husk after it is summoned.', {
    onSummon: async (g, u) => {
      if (await g.choose(u.owner, { kind: 'yesno', text: 'Blud Herald: kill it now (its 3 souls linger)?' })) { g.flash('Blud Herald', 'Gives itself up'); await g.kill(u); }
    },
  }),
  cr('Bloodflats', 'BludReaper', 'Blud Reaper', 4, 1, 'Bloodlust: You may add up to 2 husks to your Lingering Souls from your hand.', {
    onBloodlust: async (g, u) => {
      const p = u.owner;
      const picks = await g.pickFromHand(p, 2, 'Blud Reaper: add up to 2 husks from your hand to your Lingering Souls', 'discard', (i) => g.def(i).type === 'creature', 0);
      for (const i of picks) { g.removeFrom(g.hand(p), i); g.pl(p).souls.push(i); g.log(`${g.def(i).name} becomes a Lingering Soul.`); }
    },
  }),
  cr('Bloodflats', 'Bludwurm', 'Bludwurm', 5, 0, 'Bloodlust: Return a husk card from your Purgatory to your hand.', {
    onBloodlust: async (g, u) => { await g.reclaim(u.owner, (d) => d.type === 'creature', 'Bludwurm'); },
  }),
  cr('Bloodflats', 'GoblinBludfiend', 'Goblin Bludfiend', 2, 2, 'Horde. Rush.', { kw: { horde: true, rush: true } }),
  cr('Bloodflats', 'Grief', 'Grief', 10, 0, 'Whenever another of your husks die, Condemn this card.', {
    onFriendlyDeath: async (g, u) => { g.log('Grief is Condemned.'); g.removeUnit(u, g.pl(u.owner).purgatory); },
  }),
  cr('Bloodflats', 'HighBludLord', 'High Bludlord', 3, 1, 'Summon: Kill one of your husks, then kill an enemy husk with up to 2 more Power than it had.', {
    onSummon: async (g, u) => {
      const p = u.owner;
      const own = g.unitsOf(p);
      if (!own.length) return;
      const mine = g.unit(await g.choose(p, { kind: 'unit', text: 'High Bludlord: kill one of your husks', options: own.map((x) => x.uid), intent: 'sacrifice' })) ?? own[0];
      const limit = g.power(mine) + 2;
      await g.kill(mine);
      const foes = g.unitsOf(other(p)).filter((x) => g.power(x) <= limit);
      if (!foes.length) return;
      const uid = await g.choose(p, { kind: 'unit', text: `High Bludlord: kill an enemy husk with ${limit} or less Power`, options: foes.map((x) => x.uid), intent: 'harm' });
      const t = g.unit(uid);
      if (t) await g.kill(t);
    },
  }),
  cr('Bloodflats', 'Minotaur', 'Minotaur', 3, 1, 'Rush. Summon: Immediately move forward 1 if a husk has died this turn.', {
    kw: { rush: true },
    onSummon: async (g, u) => {
      if (!g.s.deathsThisTurn || !g.canMoveUnit(u)) return;
      const dest = { r: u.pos.r + fwd(u.owner), c: u.pos.c };
      if (g.allureOk(u, u.pos, dest)) { g.log('The Minotaur charges!'); g.flash('Minotaur', 'Charges forward'); await g.performMove(u, dest); }
    },
  }),
  cr('Bloodflats', 'Pheonix', 'Pheonix', 3, 2, 'Death: Move up to 3 husks from your Purgatory to your Lingering Souls.', {
    onDeath: async (g, p) => {
      const pl = g.pl(p);
      const opts = pl.purgatory.filter((i) => !i.faceDown && g.def(i).type === 'creature');
      if (!opts.length) return;
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Pheonix: move up to 3 husks from Purgatory to your Lingering Souls', options: opts, min: 0, max: Math.min(3, opts.length), intent: 'best' });
      const moved = opts.filter((x) => ids.includes(x.iid));
      for (const i of moved) { g.removeFrom(pl.purgatory, i); pl.souls.push(i); }
      if (moved.length) {
        g.flash('Pheonix', `${moved.length} soul${moved.length > 1 ? 's' : ''} rise from the ashes`);
        g.log(`Pheonix: ${moved.map((i) => g.def(i).name).join(', ')} become${moved.length > 1 ? '' : 's'} Lingering Souls.`);
      }
    },
  }),
  cr('Bloodflats', 'UndeadDragon', 'Undead Dragon', 4, 1, 'Nullify. Rot Breath - Command: Kill any husk directly in front of this card.', {
    kw: { nullify: true },
    command: {
      text: 'Rot Breath — kill the husk directly in front.',
      can: (g, u) => !!g.unitAt({ r: u.pos.r + fwd(u.owner), c: u.pos.c }),
      run: async (g, u) => { const t = g.unitAt({ r: u.pos.r + fwd(u.owner), c: u.pos.c }); if (t) await g.kill(t); },
    },
  }),
  cr('Bloodflats', 'UndeadGhoul', 'Undead Ghoul', 2, 2, 'Horde. Death: Summon an Undead husk from your Purgatory.', {
    kw: { horde: true },
    onDeath: async (g, p) => {
      const opts = g.pl(p).purgatory.filter((i) => !i.faceDown && g.def(i).type === 'creature' && g.def(i).name.includes('Undead') && g.summonSpaces(p, i).length);
      if (!opts.length) return;
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Undead Ghoul: summon an Undead husk from your Purgatory', options: opts, min: 0, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]);
      if (i) { g.flash('Undead Ghoul', 'Summons from Purgatory'); await g.effectSummon(p, i, g.pl(p).purgatory); }
    },
  }),
  cr('Bloodflats', 'UndeadGoliath', 'Undead Goliath', 6, 0, 'Cannot be Commanded. Bloodlust: move this card forward 1.', {
    cantCommand: true,
    onBloodlust: async (g, u) => {
      if (!g.canMoveUnit(u)) return;
      const dest = { r: u.pos.r + fwd(u.owner), c: u.pos.c };
      if (!g.allureOk(u, u.pos, dest)) return;
      g.log('The Undead Goliath lurches forward.');
      g.flash('Undead Goliath', 'Lurches forward');
      await g.performMove(u, dest);
    },
  }),
  cr('Bloodflats', 'UndeadNecromancer', 'Undead Necromancer', 3, 0, 'Nullify. Your other Undead husks have +2 Power.', {
    kw: { nullify: true },
    aura: (g, src, t) => (t.owner === src.owner && t.uid !== src.uid && g.topDef(t).name.includes('Undead') ? 2 : 0),
  }),
  cr('Bloodflats', 'VampireDeathlord', 'Vampire Deathlord', 5, 0, 'Bloodlust: you may Summon this card from your Purgatory.', { purgatoryBloodlust: true }),
  cr('Bloodflats', 'VampireSpawn', 'Vampire Spawn', 1, 2, 'Bloodlust: you may summon this card from your hand.', { handOnBloodlust: true }),

  cr('Bloodflats', 'AzhogUndeadArtery', 'Azhog, Undead Artery', 6, 6, 'Condemn this card when drawn. Nullify. At the end of your turn, Kill any husk.', {
    kw: { nullify: true }, legendary: true, maxCopies: 1, condemnOnDraw: true,
    note: 'Legendary. It never reaches your hand from the deck: bring it back from Purgatory (Undead Ghoul, Vampire magic, Emergence…).',
    onTurnEnd: async (g, u) => {
      if (g.s.active !== u.owner) return;
      const opts = g.s.units.filter((x) => x !== u).map((x) => x.uid);
      if (!opts.length) return;
      const t = g.unit(await g.choose(u.owner, { kind: 'unit', text: 'Azhog: kill any husk', options: opts, intent: 'harm' }));
      if (!t) return;
      g.flash('Azhog, Undead Artery', `Drains ${g.unitName(t)}`);
      await g.kill(t);
    },
  }),

  sp('Bloodflats', 'Ablaze', 'Ablaze', 6, 'Target any Lane or Row. All husks in the chosen area suffer 6 damage.', {
    target: { kind: 'line' },
    resolve: async (g, _p, k: number) => {
      const hit = g.s.units.filter((u) => (k < 3 ? u.pos.c === k : u.pos.r === k - 3));
      for (const u of hit) await g.damage(u, 6);
    },
  }),
  sp('Bloodflats', 'BindinBlood', 'Bind in Blood', 5, 'Banish target husk. Return a husk with less Soul Value from your Purgatory to your hand.', {
    target: { kind: 'unit', text: 'choose a husk to Banish' },
    resolve: async (g, p, uid) => {
      const u = g.unit(uid);
      if (!u) return;
      const souls = g.topDef(u).souls ?? 0;
      const name = g.topDef(u).name;
      g.pl(u.owner).banished.push(g.takeTopCard(u)); // Banished, not killed: no soul lingers and nothing triggers
      g.log(`${name} is Banished.`);
      await g.reclaim(p, (d) => d.type === 'creature' && (d.souls ?? 0) < souls, 'Bind in Blood');
    },
  }),
  sp('Bloodflats', 'Bloodboil', 'Bloodboil', 0, 'Target husk suffers 1 damage.', {
    target: { kind: 'unit', text: 'choose a husk' },
    resolve: async (g, _p, uid) => { const u = g.unit(uid); if (u) await g.damage(u, 1); },
  }),
  sp('Bloodflats', 'Bloodsurge', 'Bloodsurge', 2, 'Raise your husks power by 4 for this battle.', { battle: true, resolve: async (g, p) => g.battleMod(p, 4, 'Bloodsurge') }),
  sp('Bloodflats', 'BludRitual', 'Blud Ritual', 1, 'Kill one of your husks. Draw 2 cards.', {
    canCast: (g, p) => g.unitsOf(p).length > 0,
    resolve: async (g, p) => { await g.sacrifice(p, 'Blud Ritual'); await g.draw(p, 2); },
  }),
  sp('Bloodflats', 'Emergence', 'Emergence', 4, 'Summon any husk from any purgatory or lingering souls zone.', { flash: 'Summons from beyond',
    canCast: (g, p) => emergenceOptions(g, p).length > 0,
    resolve: async (g, p) => {
      const opts = emergenceOptions(g, p);
      if (!opts.length) return;
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Emergence: summon a husk from any Purgatory or Lingering Souls', options: opts, min: 1, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]) ?? opts[0];
      const zone = g.s.players.map((pl) => [pl.purgatory, pl.souls]).flat().find((z) => z.includes(i))!;
      await g.effectSummon(p, i, zone);
    },
  }),
  sp('Bloodflats', 'Resummon', 'Resummon', 1, 'If your husk dies during this battle, Summon it instead.', { flash: 'Will rise again if slain',
    battle: true, resolve: async (g, p) => { if (g.s.battle) g.s.battle.resummon[p] = true; },
  }),
  sp('Bloodflats', 'Silence', 'Silence', 2, 'Remove all abilities from the enemy husk for this battle.', { hits: 'enemy',
    battle: true,
    resolve: async (g, p) => { const e = g.enemyCombatant(p); if (e && g.s.battle) { g.s.battle.silenced.push(e.uid); g.log(`${g.topDef(e).name} is Silenced.`); } },
  }),

  // ───────────── The Dark Forest ─────────────
  cr('DarkForest', 'ArchFae', 'Arch-Fae of the Murk', 6, 3, 'Your spells cost 1 less for each other Fae you control.', {
    spellCostMod: (g, src) => g.activeUnits().filter((u) => u.owner === src.owner && u.uid !== src.uid && g.topDef(u).name.includes('Fae')).length,
  }),
  cr('DarkForest', 'CorruptedTreant', 'Corrupted Treant', 3, 2, 'Your husks in your backrow have +2 Power.', {
    aura: (_g, src, t) => (t.owner === src.owner && t.pos.r === backRow(src.owner) ? 2 : 0),
  }),
  cr('DarkForest', 'FaeSpriggan', 'Fae Spriggan', 0, 3, 'Allure. +4 Power when defending. While it is defending, your battle spells cost 0.', {
    kw: { allure: true },
    powerMod: (g, u) => (g.isDefending(u) ? 4 : 0),
    spellCostMod: (g, src, d) => (d.battle && g.isDefending(src) ? 99 : 0),
  }),
  cr('DarkForest', 'Fear', 'Fear', 8, 0, 'Stealth. Fear cannot attack.', {
    kw: { stealth: true },
    noAttack: true,
  }),
  cr('DarkForest', 'ForestDrake', 'Forest Drake', 3, 1, 'Stealth. Ambush: +4 Power this Battle.', {
    kw: { stealth: true },
    onAmbush: async (g, u) => { const b = g.s.battle; if (b && (b.attacker === u.uid || b.defender === u.uid)) g.addBattleMod(u.uid, 4, 'Ambush'); },
  }),
  cr('DarkForest', 'GiantSpider', 'Giant Spider', 1, 1, 'Stealth. Husks directly in front of this husk cannot move.', {
    kw: { stealth: true },
    blocksMove: (_g, src, m) => m.pos.c === src.pos.c && m.pos.r === src.pos.r + fwd(src.owner),
  }),
  cr('DarkForest', 'GreenDragon', 'Mossback Dragon', 6, 2, 'Acid Breath - Battle: target husk suffers 2 damage.', {
    onBattle: async (g, u) => {
      const opts = g.s.units.filter((x) => x !== u).map((x) => x.uid);
      if (!opts.length) return;
      const t = g.unit(await g.choose(u.owner, { kind: 'unit', text: 'Acid Breath: choose a husk to suffer 2 damage', options: opts, intent: 'harm' }));
      if (!t) return;
      g.log(`Acid Breath sprays ${g.unitName(t)}!`);
      await g.damage(t, 2);
    },
  }),
  cr('DarkForest', 'HagoftheMurk', 'The Hag of the Murk', 2, 4, 'Whenever you reveal a Stealthed husk, give it +2 power for the turn or draw 1 card.', {
    onAllyReveal: async (g, src, r) => {
      if (r === src) return;
      const k = await g.choose(src.owner, { kind: 'option', text: `The Hag of the Murk: ${g.topDef(r).name} was revealed`, options: ['Give it +2 Power this turn', 'Draw 1 card'] });
      if (k === 1) await g.draw(src.owner, 1); else g.addTurnBuff(r, 2, 'Hag of the Murk');
    },
  }),
  cr('DarkForest', 'MurkGoblin', 'Murk Goblin', 2, 1, 'Horde. +3 Power when attacking.', { kw: { horde: true }, powerMod: (g, u) => (g.isAttacking(u) ? 3 : 0) }),
  cr('DarkForest', 'MurkWarg', 'Murk Warg', 1, 1, 'Stealth. Ambush: Swap this card with another husk from your hand.', {
    kw: { stealth: true },
    onAmbush: async (g, u) => {
      const opts = g.hand(u.owner).filter((i) => g.def(i).type === 'creature' && !g.def(i).summonReq);
      if (!opts.length) return;
      const ids: number[] = await g.choose(u.owner, { kind: 'cards', text: 'Murk Warg: swap with a husk from your hand?', options: opts, min: 0, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]);
      if (i) { g.flash('Murk Warg', 'Swaps in a husk from hand'); await g.swapIntoUnit(u, i); }
    },
  }),
  cr('DarkForest', 'ShadowBoar', 'Shadow Boar', 1, 1, 'Stealth. Rush. +4 Power when attacking.', { kw: { stealth: true, rush: true }, powerMod: (g, u) => (g.isAttacking(u) ? 4 : 0) }),
  cr('DarkForest', 'ShadowFae', 'Shadow Fae', 1, 3, 'Stealth. Ambush: Cast a battle spell from your hand or Spell Pool for free.', {
    kw: { stealth: true },
    onAmbush: (g, u) => g.castFromAbility(u.owner, () => true, 'Shadow Fae', true),
  }),
  cr('DarkForest', 'ShadowGoblin', 'Shadow Goblin', 1, 1, 'Stealth. Horde. Ambush: Summon any number of Goblins into this Horde.', {
    kw: { stealth: true, horde: true },
    onAmbush: async (g, u) => {
      const p = u.owner;
      const opts = g.hand(p).filter((i) => g.def(i).type === 'creature' && g.hordeCompatible(g.def(i), g.topDef(u)));
      if (!opts.length) return;
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Shadow Goblin: summon Goblins from your hand into this Horde', options: opts, min: 0, max: opts.length, intent: 'best' });
      const picks = opts.filter((i) => ids.includes(i.iid));
      for (const i of picks) g.removeFrom(g.hand(p), i);
      u.stack.splice(u.stack.length - 1, 0, ...picks);
      u.stack = g.hordeOrder(u.stack); // a Goblin Lord among them rises to the top of the Horde
      if (picks.length) { g.log(`${picks.length} Goblin(s) pour out of the shadows into the Horde.`); g.flash('Shadow Goblin', `${picks.length} Goblin${picks.length > 1 ? 's join' : ' joins'} the Horde`); }
    },
  }),
  cr('DarkForest', 'OubolithSoulReaper', 'Oubolith, Soul Reaper', 3, 9, 'Allure. Spend 10 souls when summoned or Condemn Oubolith. All husks go to your lingering souls zone when they die.', {
    kw: { allure: true }, legendary: true, maxCopies: 1, reapsSouls: true,
    note: 'Legendary. Husks reaped into your Lingering Souls are yours to spend, even 0-soul ones and your opponent\'s.',
    onSummon: async (g, u) => {
      const p = u.owner;
      if (g.availableSouls(p) >= 10 && await g.choose(p, { kind: 'yesno', text: 'Oubolith: spend 10 souls to keep it? (otherwise it is Condemned)' })) {
        g.pay(p, 10);
        g.flash('Oubolith, Soul Reaper', 'Fed 10 souls');
        g.log(`${g.pl(p).name} feed${p === 0 ? '' : 's'} Oubolith 10 souls.`);
        return;
      }
      g.log('Oubolith is not fed, and is Condemned.');
      g.flash('Oubolith, Soul Reaper', 'Unfed: Condemned');
      g.removeUnit(u, g.pl(p).purgatory);
    },
  }),
  cr('DarkForest', 'SoulLilly', 'Soul Lilly', 0, 6, 'This husk cannot move.', { cantMove: true }),

  sp('DarkForest', 'AcidPit', 'Acid Pit', 1, 'The attacking husk suffers 4 damage.', { hits: 'attacker',
    battle: true, resolve: async (g) => { const a = g.s.battle && g.unit(g.s.battle.attacker); if (a) await g.damage(a, 4); },
  }),
  sp('DarkForest', 'ChokingVines', 'Choking Vines', 1, 'Put this card onto a husk. It has -2 Power and cannot move. This card is discarded at the end of the next turn.', {
    target: { kind: 'unit', text: 'choose a husk to entangle' },
    resolve: async (g, p, uid, inst, ctx) => {
      g.attach(uid, inst, p, 'vines', g.s.turn + 1); ctx.keep = true;
      g.pushFx({ kind: 'power', uid, delta: -2, label: 'Choking Vines' });
    },
  }),
  sp('DarkForest', 'Enrage', 'Enrage', 3, 'Target husk moves onto the nearest enemy. You choose if tied.', { flash: 'Forces an attack',
    target: { kind: 'unit', text: 'choose a husk to Enrage', filter: (g, _p, u) => g.unitsOf(other(u.owner)).length > 0, intent: 'own' },
    resolve: async (g, p, uid) => {
      const u = g.unit(uid);
      if (!u) return;
      const foes = g.unitsOf(other(u.owner));
      if (!foes.length) return;
      const d = Math.min(...foes.map((f) => dist(f.pos, u.pos)));
      const near = foes.filter((f) => dist(f.pos, u.pos) === d);
      const tid = near.length === 1 ? near[0].uid : await g.choose(p, { kind: 'unit', text: 'Enrage: choose which enemy it charges', options: near.map((f) => f.uid), intent: 'harm' });
      const t = g.unit(tid);
      if (t) await g.battle(u, t, { ...u.pos });
    },
  }),
  sp('DarkForest', 'Enshroud', 'Enshroud', 2, 'You may summon a husk from your hand face-down as though it had Stealth.', { flash: 'Extra face-down summon',
    canCast: (g, p) => g.hand(p).some((i) => g.def(i).type === 'creature' && g.summonSpaces(p, i).length > 0),
    resolve: async (g, p) => {
      const opts = g.hand(p).filter((i) => g.def(i).type === 'creature' && g.summonSpaces(p, i).length > 0);
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Enshroud: summon a husk face-down', options: opts, min: 0, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]);
      if (!i) return;
      const spaces = g.summonSpaces(p, i);
      if (!spaces.length) return;
      const pos = spaces.length === 1 ? spaces[0] : await g.choose(p, { kind: 'space', text: 'Enshroud: choose a space', options: spaces, intent: 'forward' });
      g.removeFrom(g.hand(p), i);
      const at = await g.paySummon(p, i, pos);
      if (!at) { g.hand(p).push(i); return; }
      await g.summonCard(p, i, at, !g.unitAt(at));
    },
  }),
  sp('DarkForest', 'Protection', 'Protection', 1, "No husk's Power can change during this Battle.", {
    battle: true,
    resolve: async (g) => {
      const b = g.s.battle; if (!b) return;
      const a = g.unit(b.attacker), d = g.unit(b.defender);
      const locked: Record<number, number> = {};
      if (a) locked[a.uid] = g.power(a);
      if (d) locked[d.uid] = g.power(d);
      b.locked = locked;
      g.log('Protection locks both husks’ Power.');
    },
  }),
  sp('DarkForest', 'Renewal', 'Renewal', 5, 'Draw a card for each husk card in your purgatory.', {
    resolve: (g, p) => g.draw(p, g.pl(p).purgatory.filter((i) => g.def(i).type === 'creature').length),
  }),
  sp('DarkForest', 'SoulTeather', 'Soul Teather', 0, 'Return a husk with 3 or less Souls, or a spell costing 3 or less, from your Purgatory to your hand.', {
    canCast: (g, p) => g.pl(p).purgatory.some((i) => !i.faceDown && ((g.def(i).type === 'creature' ? g.def(i).souls ?? 0 : g.def(i).cost ?? 0) <= 3)),
    resolve: async (g, p) => { await g.reclaim(p, (d) => (d.type === 'creature' ? d.souls ?? 0 : d.cost ?? 0) <= 3, 'Soul Teather'); },
  }),
  sp('DarkForest', 'Stalk', 'Stalk', 1, 'Target husk that is stealthed gains +4 power this Battle.', {
    battle: true,
    note: 'Constructed: works on your husk if it was revealed in this battle.',
    canCast: (g, p) => { const u = g.combatant(p); return !!u && !!g.s.battle?.revealed.includes(u.uid); },
    resolve: async (g, p) => g.battleMod(p, 4, 'Stalk'),
  }),
  sp('DarkForest', 'Translocate', 'Translocate', 2, "Immediately swap your husk's position with any other husk you own in play.", { flash: 'Swaps into the battle',
    battle: true,
    note: 'The husk swapped in takes over the battle.',
    canCast: (g, p) => { const u = g.combatant(p); return !!u && g.unitsOf(p).length > 1; },
    resolve: async (g, p) => {
      const b = g.s.battle; const u = g.combatant(p);
      if (!b || !u) return;
      const opts = g.unitsOf(p).filter((x) => x !== u);
      if (!opts.length) return;
      const x = g.unit(await g.choose(p, { kind: 'unit', text: 'Translocate: choose a husk to swap in', options: opts.map((o) => o.uid), intent: 'help' }));
      if (!x) return;
      const tmp = u.pos; u.pos = x.pos; x.pos = tmp;
      if (b.attacker === u.uid) b.attacker = x.uid; else b.defender = x.uid;
      g.log(`${g.topDef(x).name} swaps into the battle!`);
      await g.reveal(x);
    },
  }),

  // ───────────── The Frozen Peaks ─────────────
  cr('Peaks', 'CuriousSphynx', 'Curious Sphynx', 4, 1, 'Nimble. Spells from regions other than the Frozen Peaks cost you 1 less.', {
    kw: { nimble: true },
    spellCostMod: (_g, _src, d) => (d.region !== 'Peaks' ? 1 : 0),
  }),
  cr('Peaks', 'FamishedGoblin', 'Famished Goblin', 3, 0, 'Canabalize. Horde.', { kw: { cannibalize: true, horde: true } }),
  cr('Peaks', 'FrozenFae', 'Frozen Fae', 3, 1, 'Whenever you cast a spell, an enemy husk next to this card cannot move during its next turn.', {
    onAllyCast: async (g, src) => {
      const opts = g.adjacentUnits(src.pos, true).filter((u) => u.owner !== src.owner).map((u) => u.uid);
      if (!opts.length) return;
      const uid = await g.choose(src.owner, { kind: 'unit', text: 'Frozen Fae: freeze an adjacent enemy in place', options: opts, optional: true, intent: 'harm' });
      const v = uid == null ? null : g.unit(uid);
      if (!v) return;
      v.noMoveTurn = g.s.active === v.owner ? g.s.turn : g.s.turn + 1;
      g.flash('Frozen Fae', `${g.unitName(v)} is frozen in place`);
      g.log(`Frozen Fae: ${g.unitName(v)} cannot move during its next turn.`);
    },
  }),
  cr('Peaks', 'GoatBrute', 'Goat Brute', 5, 0, 'Canabalize.', { kw: { cannibalize: true } }),
  cr('Peaks', 'GoatMan', 'Goat Man', 3, 0, 'Rush. Canabalize.', { kw: { rush: true, cannibalize: true } }),
  cr('Peaks', 'GoatRitualist', 'Goat Ritualist', 3, 1, 'Whenever you Canabalize a card draw 1 card.', { onAllyCannibalize: (g, src) => g.draw(src.owner, 1) }),
  cr('Peaks', 'Jackalope', 'Fleeing Jackalope', 3, 2, 'You may return this card to your hand whenever it is killed.', {
    onDeath: async (g, p, inst) => {
      const pl = g.pl(p);
      // Oubolith may have reaped it into the other player's souls: then it isn't ours to take back.
      const i = pl.souls.find((x) => x.iid === inst.iid) ?? pl.purgatory.find((x) => x.iid === inst.iid && !x.faceDown);
      if (!i) return;
      if (!await g.choose(p, { kind: 'yesno', text: 'Fleeing Jackalope: return it to your hand?' })) return;
      g.removeFrom(pl.souls, i); g.removeFrom(pl.purgatory, i);
      g.hand(p).push(i);
      g.flash('Fleeing Jackalope', 'Escapes back to hand');
      g.log('The Fleeing Jackalope escapes back to hand.');
    },
  }),
  cr('Peaks', 'Loneliness', 'Loneliness', 9, 0, 'Nimble. If you have 2 or more other husks on your field at the end of the turn, Loneliness dies.', {
    kw: { nimble: true },
    onTurnEnd: async (g, u) => { if (g.unitsOf(u.owner).filter((x) => x !== u).length >= 2) { g.log('Loneliness cannot bear the company.'); await g.kill(u); } },
  }),
  cr('Peaks', 'MigratoryPreditor', 'Migratory Preditor', 3, 1, '+5 Power when battling a husk from another region.', {
    powerMod: (g, u) => {
      const b = g.s.battle;
      if (!b) return 0;
      const foe = b.attacker === u.uid ? b.defender : b.defender === u.uid ? b.attacker : null;
      const f = foe == null ? null : g.unit(foe);
      return f && !f.faceDown && g.topDef(f).region !== 'Peaks' ? 5 : 0;
    },
  }),
  cr('Peaks', 'PrimevalDragon', 'Primeval Dragon', 6, 2, 'Cannibalize. Lost Magic - Battle: Cast a spell costing 3 or less. You pay its cost.', {
    kw: { cannibalize: true },
    note: 'Lost Magic: in each of its battles you may cast a spell costing 3 or less from your hand or Spell Pool, paying its soul cost as usual.',
    onBattle: (g, u) => g.castFromAbility(u.owner, (d) => (d.cost ?? 0) <= 3, 'Lost Magic', 'any', true),
  }),
  cr('Peaks', 'Roc', 'Roc', 4, 2, 'Nimble.', { kw: { nimble: true } }),
  cr('Peaks', 'SnowHag', 'Snow Hag', 2, 1, 'Allure. Your other defending husks with Allure get +2.', {
    kw: { allure: true },
    aura: (g, src, t) => (t.owner === src.owner && t.uid !== src.uid && g.isDefending(t) && g.hasKw(t, 'allure') ? 2 : 0),
  }),
  cr('Peaks', 'UndeadHorseman', 'Undead Horseman', 4, 0, 'You may move one adjacent undead with Undead Horseman.', { passengers: 'oneUndead' }),
  cr('Peaks', 'Wendigo', 'Wendigo', 5, 0, 'Canibalize. Rush. -2 Power while defending.', { kw: { cannibalize: true, rush: true }, powerMod: (g, u) => (g.isDefending(u) ? -2 : 0) }),

  cr('Peaks', 'KruscVoracious', 'Krusc, Voracious', 7, 0, 'You must kill 3 husks from your backrow to summon this card. Cannibalize at the start of each of your turns.', {
    legendary: true, maxCopies: 1,
    note: 'Legendary. Only when all three back-row spaces hold your husks; it takes the space of one of them.',
    summonReq: {
      can: (g, p) => backRowHusks(g, p).length === 3,
      spaces: (g, p) => backRowHusks(g, p).map((u) => ({ ...u.pos })),
      pay: async (g, p) => {
        g.flash('Krusc, Voracious', 'Devours your back row');
        // Every card of a Horde, once each: a card that rises instead (Undead Skeleton, Zombie) keeps its place, and
        // killing until the space is empty would never end while it keeps rising back onto the same Horde.
        for (const u of backRowHusks(g, p)) for (let n = u.stack.length; n > 0 && g.alive(u); n--) await g.kill(u);
      },
    },
    onTurnStart: async (g, u) => { g.log('Krusc hungers.'); await g.cannibalize(u); },
  }),

  sp('Peaks', 'ArcticWind', 'Arctic Wind', 1, 'End a Battle against an attacker with 7 or less Power. Return it to its previous space, then 1 space to the side if able.', { flash: 'Ends the battle', hits: 'attacker',
    battle: true,
    canCast: (g) => { const b = g.s.battle; const a = b && g.unit(b.attacker); return !!a && g.power(a) <= 7; },
    resolve: async (g, p) => {
      const b = g.s.battle; if (!b) return;
      g.endBattle();
      const a = g.unit(b.attacker);
      if (!a) return;
      const sides = [{ r: a.pos.r, c: a.pos.c - 1 }, { r: a.pos.r, c: a.pos.c + 1 }].filter((x) => inBoard(x) && !g.unitAt(x));
      if (!sides.length) return;
      const x = sides.length === 1 ? sides[0] : await g.choose(p, { kind: 'space', text: 'Arctic Wind: blow the attacker to which side?', options: sides });
      a.pos = { ...x };
    },
  }),
  sp('Peaks', 'AurorasGuidance', 'Auroras Guidance', 2, 'Draw 4 cards, then Condemn 5.', {
    resolve: async (g, p) => { await g.draw(p, 4); await g.condemnFromHand(p, p, 5); },
  }),
  sp('Peaks', 'AwakenAncientMagic', 'Awaken Ancient Magic', 20, 'You win the game.', { flash: 'The ancient magic awakens',
    resolve: async (g, p) => {
      g.s.winner = p;
      g.log(`★ The ancient magic awakens: ${g.pl(p).name} ${p === 0 ? 'win' : 'wins'} the game!`);
      throw new GameOver();
    },
  }),
  sp('Peaks', 'BuriedinSnow', 'Buried in Snow', 3, "Return target husk to its owner's hand.", {
    target: { kind: 'unit', text: 'choose a husk to return to hand' },
    resolve: async (g, _p, uid) => {
      const u = g.unit(uid); if (!u) return;
      const name = g.unitName(u);
      g.removeUnit(u, g.hand(u.owner)); // the whole husk (every card of a Horde) goes back to hand
      g.log(`${name} is buried in snow and returns to its owner's hand.`);
    },
  }),
  sp('Peaks', 'InteruptedHybernation', 'Interupted Hybernation', 2, 'Swap your defending husk with a husk from your hand.', { flash: 'Swaps in a new defender',
    battle: true,
    canCast: (g, p) => { const u = g.combatant(p); return !!u && g.isDefending(u) && g.hand(p).some((i) => g.def(i).type === 'creature'); },
    resolve: async (g, p) => {
      const u = g.combatant(p); if (!u) return;
      const opts = g.hand(p).filter((i) => g.def(i).type === 'creature' && !g.def(i).summonReq);
      const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Interupted Hybernation: choose a husk to defend instead', options: opts, min: 1, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]) ?? opts[0];
      if (i) await g.swapIntoUnit(u, i);
    },
  }),
  sp('Peaks', 'Pitfall', 'Pitfall', 4, 'Kill an attacking husk', { hits: 'attacker',
    battle: true,
    canCast: (g, p) => { const a = g.s.battle && g.unit(g.s.battle.attacker); return !!a && a.owner !== p; },
    resolve: async (g) => { const a = g.s.battle && g.unit(g.s.battle.attacker); if (a) await g.kill(a); },
  }),
  sp('Peaks', 'PrimortialRune', 'Primordial Rune', 0, 'Your next spell costs 2 less to cast this turn.', { flash: 'Next spell costs 2 less',
    resolve: async (g, p) => { g.pl(p).spellDiscount += 2; },
  }),
  sp('Peaks', 'SnowBlind', 'Snow Blind', 3, 'Stealth all husks.', { hits: 'all',
    canCast: (g) => g.s.units.length > 0,
    resolve: async (g) => { for (const u of g.s.units) { u.faceDown = true; u.summonedFaceDown = false; } g.log('A blizzard hides every husk.'); },
  }),

  // ───────────── The Vast ─────────────
  cr('Vast', 'AlluringSiren', 'Tempting Siren', 0, 2, 'Allure. Cannot Move. Drown both husks after battle.', { kw: { allure: true }, cantMove: true }),
  cr('Vast', 'CoralDragon', 'Coral Dragon', 5, 2, 'Steam Breath - Battle: Defending enemies have -2 Power and Drown if killed.', {
    onBattle: async (g, u) => {
      const b = g.s.battle!;
      if (b.attacker !== u.uid) return;
      g.addBattleMod(b.defender, -2, 'Steam Breath');
      b.drownIfKilled.push(b.defender);
    },
  }),
  cr('Vast', 'DeathlessWhale', 'Deathless Whale', 4, 0, 'Death: Draw 3 cards, then shuffle this card into your deck.', {
    onDeath: async (g, p, inst) => {
      await g.draw(p, 3);
      const pl = g.pl(p);
      const i = pl.souls.find((x) => x.iid === inst.iid) ?? pl.purgatory.find((x) => x.iid === inst.iid);
      if (!i) return;
      g.removeFrom(pl.souls, i); g.removeFrom(pl.purgatory, i);
      pl.deck.splice(Math.floor(g.rand() * (pl.deck.length + 1)), 0, { iid: i.iid, cardId: i.cardId });
      g.log('The Deathless Whale sinks back into the deck.');
    },
  }),
  cr('Vast', 'Dread', 'Dread', 9, 0, 'After you draw, Drown 2 cards from your hand.', { afterDraw: (g, u) => g.drownFromHand(u.owner, 2) }),
  cr('Vast', 'FamishedSirens', 'Famished Sirens', 3, 2, 'Stealth. Husks killed by this card are Drowned.', { kw: { stealth: true }, drownsVictims: true }),
  cr('Vast', 'GiantCrab', 'Giant Crab', 2, 1, 'Battle: +4 Power when defending.', { powerMod: (g, u) => (g.isDefending(u) ? 4 : 0) }),
  cr('Vast', 'GorgingFish', 'Gorging Fish', 1, 3, 'Stealth. Death: Draw 1 card.', { kw: { stealth: true }, onDeath: (g, p) => g.draw(p, 1) }),
  cr('Vast', 'LightKeeper', 'Undead Lightkeeper', 0, 4, 'Other husks in the same lane lose Stealth and Rush.', { stripsLane: true }),
  cr('Vast', 'MistFae', 'Mist Fae', 0, 3, 'You may cast spells from your Purgatory. Drown them after they resolve.', { castFromPurgatory: true }),
  cr('Vast', 'RegalSiren', 'Regal Siren', 4, 3, 'Your Siren creautures gain Rush. Draw a card whenever a husk in play Drowns.', {
    grantsRush: (g, src, t) => t.owner === src.owner && g.topDef(t).name.includes('Siren'),
    onAnyDrown: (g, src) => g.draw(src.owner, 1),
  }),
  cr('Vast', 'SeaSerpent', 'Sea Serpent', 5, 0, 'Stealth.', { kw: { stealth: true } }),
  cr('Vast', 'TheKraken', 'The Kraken', 4, 1, 'Summon: you may drown any number of your husks in play. +1 Power for each drowned card.', {
    note: 'Counts every Drowned card in both Purgatories, however it was Drowned.',
    powerMod: (g) => g.s.players.reduce((n, pl) => n + pl.purgatory.filter((i) => i.faceDown).length, 0),
    onSummon: async (g, u) => {
      const opts = g.unitsOf(u.owner).filter((x) => x !== u);
      if (!opts.length) return;
      const ids: number[] = await g.choose(u.owner, { kind: 'units', text: 'The Kraken: drown any of your other husks (+1 Power each)', options: opts.map((x) => x.uid), min: 0, max: opts.length, intent: 'none' });
      for (const id of ids) {
        const x = g.unit(id);
        if (!x) continue;
        while (g.alive(x)) await g.drownUnit(x); // each Drowned card counts toward its Power
      }
    },
  }),
  cr('Vast', 'IslandTortoise', 'Island Tortoise', 15, 0, 'Nullify. Cannot be Commanded.', {
    kw: { nullify: true }, cantCommand: true,
    note: 'An island on four flippers: it never moves on its own, but anything that attacks it meets 15 Power.',
  }),
  cr('Vast', 'MistGoblin', 'Mist Goblin', 2, 2, 'Horde. Can be summoned onto a Horde in any space.', {
    kw: { horde: true }, hordeAnywhere: true,
    note: 'It joins any Goblin Horde you have in play, front line included, not just ones in your back row.',
  }),
  sp('Vast', 'NullMagic', 'Null Magic', 3, 'Happens before any other spell. Cancel all other spells cast during this battle.', { flash: 'Every other spell is unmade', hits: 'all',
    battle: true, nullsBattle: true,
    note: "When your opponent casts a spell in a battle you may answer it with Null Magic: it happens first, so that spell never takes effect at all. Spells that already resolved earlier in the battle lose their effect on it (Power, Silence, Protection, Resummon, Drowning, damage to the husks), though kills, swaps and cards drawn stay. No other spell can be cast for the rest of the battle.",
    resolve: async (g) => g.nullBattleSpells(),
  }),
  cr('Vast', 'Waterhorse', 'Kelpi', 2, 2, 'Command: When this card moves, you may move your adjacent husks with it.', { passengers: 'allAdjacent' }),

  cr('Vast', 'LevianeothSurgingTide', 'Levianeoth, Surging Tide', 10, 3, 'You must drown 5 cards from your purgatory to summon this card. Summon: All enemy husks move 1 space toward the enemy player.', {
    legendary: true, maxCopies: 1,
    note: 'Legendary. The tide drives every enemy husk 1 space back toward its owner; yours stay where they are.',
    summonReq: {
      can: (g, p, self) => drownable(g, p, self).length >= 5,
      pay: async (g, p, self) => {
        const opts = drownable(g, p, self);
        const ids: number[] = await g.choose(p, { kind: 'cards', text: 'Levianeoth: Drown 5 cards from your Purgatory', options: opts, min: 5, max: 5, intent: 'discard' });
        const picks = opts.filter((i) => ids.includes(i.iid)).slice(0, 5);
        for (const i of opts) if (picks.length < 5 && !picks.includes(i)) picks.push(i);
        const pl = g.pl(p);
        for (const i of picks) { g.removeFrom(pl.purgatory, i); pl.purgatory.unshift({ ...i, faceDown: true }); }
        g.log(`${pl.name} Drown${p === 0 ? '' : 's'} ${picks.map((i) => g.def(i).name).join(', ')}.`);
      },
    },
    onSummon: async (g, u) => {
      g.flash('Levianeoth, Surging Tide', 'The tide surges forward');
      await pushToward(g, other(u.owner), g.unitsOf(other(u.owner)));
    },
  }),

  sp('Vast', 'Bloat', 'Bloat', 0, "Drown a card from target player's lingering souls.", {
    note: "Constructed: targets your opponent's Lingering Souls.",
    canCast: (g, p) => g.pl(other(p)).souls.length > 0,
    resolve: async (g, p) => {
      const pl = g.pl(other(p));
      const opts = [...pl.souls];
      const ids: number[] = await g.choose(p, { kind: 'cards', text: "Bloat: Drown one of your opponent's Lingering Souls", options: opts, min: 1, max: 1, intent: 'best' });
      const i = opts.find((x) => x.iid === ids[0]) ?? opts[0];
      if (!i) return;
      g.removeFrom(pl.souls, i);
      pl.purgatory.unshift({ ...i, faceDown: true });
      g.log(`${g.def(i).name} is Drowned in ${g.poss(other(p))} Purgatory.`);
    },
  }),
  sp('Vast', 'MorbidCuriosity', 'Morbid Curiosity', 2, 'Draw 3 cards, then Drown 2 cards from your hand.', {
    resolve: async (g, p) => { await g.draw(p, 3); await g.drownFromHand(p, 2); },
  }),
  sp('Vast', 'Noyade', 'Noyade', 4, 'Drown target husk.', {
    target: { kind: 'unit', text: 'choose a husk to Drown' },
    resolve: async (g, _p, uid) => { const u = g.unit(uid); if (u) await g.drownUnit(u); },
  }),
  sp('Vast', 'TidalWave', 'Tidal Wave', 6, 'Move any number of husks 1 space towards any target player.', { flash: 'Moves any husks',
    resolve: async (g, p) => {
      const k = await g.choose(p, { kind: 'option', text: 'Tidal Wave: push husks toward…', options: ['Your opponent', 'You'] });
      const toward = (k === 1 ? p : other(p)) as PlayerId;
      const all = g.s.units.map((u) => u.uid);
      if (!all.length) return;
      const ids: number[] = await g.choose(p, { kind: 'units', text: 'Tidal Wave: choose husks to move', options: all, min: 0, max: all.length, intent: k === 0 ? 'own' : 'none' });
      await pushToward(g, toward, ids.map((id) => g.unit(id)!).filter(Boolean));
    },
  }),
  sp('Vast', 'StormSurge', 'Storm Surge', 3, 'Target enemy husk moves 1 space backward if able.', {
    target: { kind: 'unit', text: 'choose an enemy husk to drive back', filter: (g, p, u) => u.owner !== p },
    resolve: async (g, _p, uid) => {
      const u = g.unit(uid);
      if (!u) return;
      const dest = { r: u.pos.r - fwd(u.owner), c: u.pos.c };
      if (!inBoard(dest) || g.unitAt(dest) || !g.canMoveUnit(u)) { g.log(`${g.unitName(u)} holds its ground.`); return; }
      u.pos = dest;
      g.log(`The storm drives ${g.unitName(u)} back.`);
    },
  }),
  sp('Vast', 'Whirlpool', 'Whirlpool', 3, 'Shuffle your purgatory into your deck, including all Drowned cards.', {
    resolve: async (g, p) => {
      const pl = g.pl(p);
      pl.deck.push(...pl.purgatory.map((i) => ({ iid: i.iid, cardId: i.cardId })));
      pl.purgatory = [];
      g.shuffle(pl.deck);
      g.log(`${pl.name} shuffle${p === 0 ? '' : 's'} Purgatory into ${p === 0 ? 'your' : 'their'} deck.`);
    },
  }),
];

const BY_ID = new Map(CARDS.map((c) => [c.id, c]));
/**
 * A card the viewer isn't allowed to see (an opponent's hand, any deck, a face-down husk), as sent by the online
 * server. It is never in CARDS, so it can't be collected, drafted or built into a deck.
 */
export const HIDDEN_CARD: CardDef = { id: 'Hidden', name: 'Hidden card', region: 'Basics', type: 'creature', img: 'cards/CardBack.png?v=2', text: '', power: 0, souls: 0 };
BY_ID.set(HIDDEN_CARD.id, HIDDEN_CARD);
/** A card a bot can't see (the opponent's hand, Spell Pool and deck, in the bot's own simulations): it can't be played. */
export const UNKNOWN_CARD: CardDef = { id: 'Unknown', name: 'Unknown card', region: 'Basics', type: 'spell', img: 'cards/CardBack.png?v=2', text: '', cost: 99, canCast: () => false };
BY_ID.set(UNKNOWN_CARD.id, UNKNOWN_CARD);
/** An enemy face-down husk, in a bot's simulations: it guesses an ordinary 3-Power husk with no abilities. */
export const UNKNOWN_HUSK: CardDef = { id: 'UnknownHusk', name: 'Face-down husk', region: 'Basics', type: 'creature', img: 'cards/CardBack.png?v=2', text: '', power: 3, souls: 1, kw: { stealth: true } };
BY_ID.set(UNKNOWN_HUSK.id, UNKNOWN_HUSK);
export function getCard(id: string): CardDef {
  const c = BY_ID.get(id);
  if (!c) throw new Error(`Unknown card ${id}`);
  return c;
}
export const isConstructedLegal = (c: CardDef) => c.type !== 'starter';
