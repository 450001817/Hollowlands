# Hollowlands — prototype

An offline prototype of Hollowlands. It covers the full game (draft, runs into the wilds, duels in the Acropolis), browsing the card pool, building decks, and playing constructed matches against a bot. Nothing talks to a network. Decks are saved in the browser's localStorage.

_Players call the creatures **Husks** and skill points **Empowerments**; the code still uses `creature` and `skill` internally._

Each round starts on the island map (`public/map/island.png`, a PixelLab drawing): the Acropolis in the centre, the Bloodflats top-left, the Dark Forest top-right, the Frozen Peaks bottom-right and the Vast bottom-left. Point at a land to preview it, click to send your soul there.

## Online play

The online server (`server/index.ts`) is **authoritative**: every match runs there on the real engine. Each player is sent only their own view (`src/net/view.ts`), with no opponent's hand, no decks, no face-down husks and no random seed, turned so they are always player 0 at the bottom. Every action and prompt answer is checked against what the engine offered before it's applied.
- **Running it locally:** `npm run server` (port 8787) alongside `npm run dev`; the dev server passes `/ws` through to it. Then use Duel matchmaking → Online.
- **Playing:** *Find a match* pairs you with the next player looking. *Host a room* gives a 5-letter code a friend can join with.
- **Dropped connections:** a dropped player has 60 seconds to reconnect (the browser rejoins automatically) before forfeiting.
- **Tests:** `server/server.test.ts` plays real duels between two WebSocket clients and checks that no hidden card ever reaches the other player.

### Full online games (2 to 8 players)

From **New game → Play online**: *Host a game* (choose 2 to 8 seats and share the 5-letter code), *Join* with a friend's code, or *Quick game* (joins an open game; it starts when full, or 30 seconds after a second player arrives). Bots fill the empty seats. The whole game runs on the server (`server/game-host.ts`):
- **What players see:** each player sees only their own cards and draft pack, never the seed (`src/net/campaign-view.ts`).
- **What players can do:** only whitelisted actions for their own seat.
- **Battles:** every battle (wild husks, champion duels, standoffs) is a server match.

Keeping the game moving:
- **Action clock:** every decision a player owes (a draft pick, a step in a run, a turn or choice in a match, opening a pack) has a **1-minute clock**. When it runs out, a bot makes that one decision and the player gets a strike. After **3 strikes** a bot takes their seat for the rest of the game.
- **Deck building:** decks are built only after the draft and before each champion match (the round's duels and each standoff round), with a **5-minute limit**. Unfinished decks are completed automatically when time runs out. A player home early from a run builds with no limit; the 5 minutes start when the last player is home. Solo games use the same phases without the clocks.
- **Reconnecting:** reloading the page drops you back into your game.

**Not yet secure:** prize-pack cards are decided by the server, but are still added to each browser's own collection until accounts arrive.

### Hosting on Render

`render.yaml` describes one free web service. It builds the game and the server (`npm run build && npm run build:server`), then runs `npm start`, which serves the game and the online server (WebSockets at `/ws`) on Render's port.

1. Push this repository to GitHub.
2. In Render, click **New → Blueprint**, pick the repository, and apply. Or use **New → Web Service** with the build and start commands above.
3. Render gives you an address like `https://hollowlands.onrender.com`. Online play works there straight away, from any browser.

On the free plan the service sleeps after 15 idle minutes, so the first visit after a quiet spell takes about a minute to wake it. Battles in progress are lost on a restart or redeploy; solo games are saved to the player's account and pick up again.

### Accounts (Google sign-in)

Players sign in with Google from the main menu. Signed in:

- **Cards live on the account.** The collection is held on the server, and only the server adds to it: prize packs from games it ran (solo or online). A browser can't add cards, so a collection can't be faked.
- **Solo games run on the server too**, so their prizes are real. They have no clocks, are saved to the account as they go (at once when the phase changes, otherwise every 20 seconds, and on disconnect), and **Continue** picks one up on any device. A game left with nobody connected for 15 minutes is put away and resumed from its save.
- **The profile, decks and career** are kept on the account. The first time a browser signs in to a new account, it brings along that browser's profile, decks and career, but never its cards.
- **Online duels** accept the ready-made decks, or a deck made only of cards the account owns. Signed out, only the ready-made decks can be played online.

Signed out, everything works as before from the browser's own storage (solo games run in the browser).

Sign-in works like Everglades. The browser gets an ID token from Google, and the server checks it against Google's public keys (no client secret). Only a hash of Google's anonymous user id is stored, never a name or email. The session is an HttpOnly cookie, which also identifies the player's WebSocket connection. iPhones, iPads and Safari sign in by redirect to `/auth/google`, because Google's popup can stick there.

**Setting it up on Render (reusing the Everglades setup):**

1. **Google:** in the Google Cloud console, open the OAuth client the Everglades game uses (**APIs & Services → Credentials**).
   - Under **Authorized JavaScript origins**, add the Hollowlands address, such as `https://hollowlands.onrender.com`, and `http://localhost:5173` for local testing.
   - Under **Authorized redirect URIs**, add `https://hollowlands.onrender.com/auth/google`.
2. **Render:** in the Hollowlands service's **Environment**, set `GOOGLE_CLIENT_ID` (the same client id as Everglades), `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (the same Upstash database as Everglades is fine).
   - Hollowlands stores its records under the `hl:` prefix and Everglades under `eg:`, so the two never touch each other's data. Set `UPSTASH_PREFIX` to change the prefix.
   - Without the Upstash settings, accounts go to `data/accounts.json`, which Render's free plan wipes on every restart.
3. Redeploy. Render's **Logs** should show `Accounts: … loaded from Upstash Redis (…, hl:*)`. If Upstash can't be reached at start-up, the server refuses to start rather than run with empty accounts.

**Dev tools (admins):** set `ADMIN_EMAILS` on Render to the Google emails of the admins, comma-separated.
- The list is checked at each Google sign-in and never stored, so after changing it, an admin signs out and back in.
- Admins get **Dev tools** on the main menu. There they find a player by their Soul Mage's name and turn **dev test mode** on or off.
- Dev test mode unlocks the entire card pool for that account: 3 copies of every constructed card (1 of each Legendary), for deck building and online duels. Testers can then play constructed matches against each other to test the metagame without collecting through packs.
- Their real collection is kept underneath (prize packs still add to it) and comes back when the mode is turned off.
- The change reaches players who are online at once.

**On your own computer:** put the same settings in a private `.env` file in this folder (it's git-ignored). The server reads it when it starts. Without `GOOGLE_CLIENT_ID`, the sign-in button is hidden and the game works signed out.

## Music

Eleven chiptune songs, written out in `src/ui/songs.ts` and played live by the sequencer in `src/ui/music.ts` on the same sound-chip voices as the effects. Each song plays a one-off intro, then loops arranged sections, with vibrato on long notes, a tempo-synced echo and drum fills.

| Place | Exploring | Battle |
|---|---|---|
| Front (landing, main menu) | *The Gathering of Souls*: D phrygian, a tritone over a pedal and a heartbeat | |
| Acropolis | *Marble and Ash*: A minor, calm and watchful | *Before the Throne*: D phrygian, ceremonial, rising to an A-major climax |
| Bloodflats | *The Red Waste*: D harmonic minor, heavy and ancient | *Blood on the Salt*: pounding octave bass, call-and-answer leads |
| Dark Forest | *Where the Murk Listens*: E dorian over murmuring arpeggios | *Hunted Among the Roots*: syncopated bass, a stalking rhythm |
| Frozen Peaks | *The White Silence*: B minor, sparse chimes and wind | *Teeth of the Glacier*: relentless eighths, glittering arpeggios |
| The Vast | *The Drowned Horizon*: C minor, rocking tides | *The Sea Rises*: swells in threes, a soaring storm chorus |

- **Battle themes** are composed separately from the exploration themes (`songs.test.ts` checks they share no lines), in the same key and mood, each with a breakdown section.
- **Checks:** the test also confirms every bar of every part adds up to 16 steps and every note is in range, so a mistyped note can't throw a song out of time.
- **Writing music:** the notation is described at the top of `songs.ts`. A component asks for music with `useMusic(mood, place)`; the most recent request plays, and songs crossfade.

## Sound

All sound effects are chiptune with a grim-dark tone, synthesised live in `src/ui/sound.ts` with the Web Audio API (no audio files).
- **Voices:** pulse waves (12.5/25/50%), a triangle bass and an 8-bit noise channel, with stepped pitch slides and arpeggios.
- **Tone:** A minor / D aeolian, with minor seconds and tritones for dread, and a short dark echo.
- **Coverage:** every button, card hovers, summons, moves, spells, battles, deaths, Kill Zone breaches, turn bells, results, bindings, travel, the recall, prize packs (charge, tear, flips, rares, new cards), the orb zoom and the soul fire.
- **Mute:** the speaker button in the bottom-right corner (remembered).
- **Adding a sound:** add a name to `Sfx` and a recipe to `PLAY`, then call `sfx(name)`.

## Deck building, runs and feedback (balance passes, Dec 2026)

- **Home ground** (`Game.HOME_BONUS` and `arena` in `src/game/engine.ts`; this replaced regional attunement): every battle is fought somewhere, and creatures from that region fight there at +1 Power, on both sides.
  - Wild husk battles and challenges between players are fought in their scene's region.
  - Champion duels, standoffs and constructed matches (online or against a bot) are neutral ground: no arena, no bonus.
  - The battle screen shows where it's fought and whose husks stand taller. Deck builders show a bar of where your cards come from, and the island map how many of a region's cards your deck holds.
- **Bounties:** each run posts a bounty on one of the region's husks (not its dragons or demon). Beat or bind it that run for +2 empowerment. It's marked with a ★ on its cost chip and in the side panel.
- **Wild husks** show their binding cost (◆) at all times: red if you can't afford it, ✓ once beaten. Each journey result pops up over the scene for a moment.
- **Battle screen:** the hand fans out. The hover preview explains the card's keywords. The ? button shows the rules. E ends the turn, N moves to the next phase, Esc cancels a selection.
- **Menu:** collection progress, crowns and games, your duel record, and a one-line summary of the saved game under Continue. Prize packs mark cards new to your collection with "New!". The deck builder can Auto-build from your collection.
- **Card changes:** listed in `BALANCE.md`, measured over 20,000-game simulations after each round.

## Balance and scene layout

- **Card power:** `POWER=1 GAMES=2500 SEED=n npx vitest run src/bench/card-power` plays simulated matches; `npm run merge-power` merges the runs.
  - Power and rarity are stored in `src/game/card-power.json` (read through `src/game/power.ts`), with the full table in `BALANCE.md`.
  - Binding cost (`bindCost` in `src/campaign/regions.ts`) follows measured power: about 3 to 4 for most Husks, never more than 10.
  - Rarity (weakest 55% common, next 30% uncommon, top 15% rare) sets how often Husks appear in the wilds and how often spells and cards are offered by shrines, prize packs and drafts.
- **Scene spots:** `npm run build-scene-layers` picks where things stand: clear of the scene edges and the climbing-path buttons, not crowding each other, and not hidden behind nearer scenery.
  - `npm run check-scenes` audits every spot the way the game draws it.
  - Sprites are spread sideways only when they share the same stretch of ground.

## Battle screen, packs and soul fire

- **Battle screen** (`src/ui/Match.tsx`, `match.css`):
  - The battle's scene is the backdrop: the region's art in the wilds, the Acropolis at night for duels.
  - Each side has a themed panel with the duelist's sprite on a plinth, scaled to fit, and icon stats (souls, hand, spell pool, deck, Purgatory).
  - The board is a raised plateau with glowing goal gates. Tiles show each Husk's source illustration (`public/art`, copied from `../CardAssets/Remastered`); hover any card to see it large.
  - A large Souls tracker sits under each side's panel; click it to see the Lingering Souls.
  - Flash messages queue, so no triggered ability is hidden by the next.
  - When a Husk crosses into the goal, the losing side's sprite shatters before the result appears.
- **Revives in battle:** a card that rises again (Undead Skeleton, Zombie, Resummon) is placed only after the winner has moved in. If no room is left, it dies (`riseQueued` in `engine.ts`).
- **Prize packs** (`src/ui/PackOpening.tsx`, `pack.css`):
  - The pack charges up in its set's particles, tears open in a burst of light, and the cards rise and flip.
  - Rares pulse gold, then flip in spinning rays.
  - Slot spell chances are 0%, 50% and 25% (`PRIZE_SPELL_CHANCE`).
- **Soul fire** (`src/ui/SoulFire.tsx`): pointing at Continue or New game on the main menu (and clicking it, which keeps it lit) sets the mage's hands and eyes alight with ghostly purple fire, drawn on the sprite's own pixel grid. Hand and eye regions are in `public/rig/kit.json`.
- **Running out of soul energy** ends the run, but any result or choice finishes first. Then a notice recalls the soul to the Acropolis, and `Campaign.recall` starts the duels. Returning early by choice goes straight back.
- **Battle-spell watermark:** reprinted battle spells keep it. `retext-cards.mjs` rebuilds the blank text box from all battle spells' originals.

## Empowerment and the wilds' tiers

- **Earning Empowerment:** +1 for every battle won against a Husk during a run, +5 for every champion match lost (Acropolis duels and standoff rounds).
- **Skill tree** (`src/campaign/skills.ts`). Tiers replace each other rather than stacking.
  - **Wellspring** costs 1, 2 and 4 for +2, +3 and +5 soul energy per run.
  - **Binder** costs 2, 3 and 5 to make every binding 1, 2 or 3 cheaper, to a minimum of 1.
  - **Gifts** can be learned in any order: Traveler (3) makes going back to an area already visited this run free and a new area 1 cheaper (at least 1), War Binding (3) makes the first lost wager each run free, and Lucky (4) rolls every chance in the wilds twice and keeps the better result.
- **Old saves:** games saved under the old tree are refunded what they spent.
- **Conjure:** in the Character screen. Spend Empowerment equal to the copies you own of a card to add another copy, so the 2nd costs 1, the 3rd 2, and so on.
- **Tiers:** each region climbs in three tiers (`src/campaign/world.ts`): the outskirts (scenes 0-7, where runs start), the deep wilds (8-11) and the summit (12-14).
  - Center paths climb up (2↔9 and 5↔11 to tier 2, 9↔12 to tier 3) or lead back down.
  - Moving sideways or down costs 1, climbing costs 2, and every move costs 1 more for each tier above the outskirts.
  - Husks get stronger as you climb. Dragons and the demon avatars are rare below the summit and common on it (`TIER_WEIGHTS` in `src/campaign/regions.ts`).

## Front of the game

- **Landing** (`src/ui/Front.tsx`): the Acropolis at night (`public/front/landing.png`) with mage silhouettes at the far end, a swirling soul orb drawn live as dithered pixel art (`src/ui/Orb.tsx`), the title fading in and "Press any button". Any key or click sends the camera rushing into the orb until its light fills the screen, and the next screen flashes in out of that light.
- **First visit**: four lore cards, then the character creator. Later visits go straight to the main menu.
- **Character creator**: male or female, 8 skin tones, 6 faces, 7 hair styles, 9 hair colours and 7 robes, all withered folk, drawn with a bold outline and shown at about a third of the screen. The profile is saved in the browser (`hollowlands.profile.v2`). Click your mage on the main menu to change it.
- **Collection**: only cards opened from prize packs (`hollowlands.collection.v2`; the old v1 collection and v1 custom decks were wiped). Custom decks can only use owned cards, up to the copies owned. Starter decks stay read-only for bot duels.
- **Main menu** (`public/front/overlook.png`): your mage at the plateau edge over the island, casting. Continue or New game, Decks & collection, Duel matchmaking (bots for now).
- **Character kit and rig**: `public/rig`, built by `npm run build-rig` from front-facing PixelLab bodies (one per body type) and edits of them in `scripts/out/rig`; each edit is split into robe, hair and face layers by comparing it with its body. Skin and hair are stored as shade maps and coloured at runtime (`src/ui/character.ts`), which also makes the purple soul version. The joint rig (`src/rig/rig.ts`) cuts every layer into torso, head, upper arms and forearms and poses them by joint angles (idle, cast, point, hit, victory, defeat); the character creator animates it (`src/ui/RigFigure.tsx`) and every other sprite is the idle pose. `/rig-preview.html` (dev only) shows every option and pose. Bots get a random look from the game seed.

## Run it

```
npm install          # once
npm run dev          # then open http://localhost:5173
```

Other scripts:

- `npm test`: rules tests, plus bot-vs-bot games across all starter decks and 40 random decks that use the whole card pool.
- `npm run build` then `npm run preview`: production build. Opening `dist/index.html` straight from disk doesn't work because browsers block module scripts on `file://`.
- `npm run build-font`: rebuilds `src/assets/fonts/HollowLofi.otf` ("Hollow Lofi"), a pixel font traced from the rules text on the card renders. It writes a glyph report to `scripts/out/`. Characters that never appear on a card are hand-drawn in `scripts/extra-glyphs.json`. The font is crisp at multiples of 8px (16/24/32).
- `GAUNTLET=1 GAMES=40 npx vitest run src/bench/deck-gauntlet`: round robin of the starter decks and challenge bots, bot against bot (add `CANDIDATES=1` for decks in `scripts/out/candidates.json`, `SHARD=i/n` to split the work across processes). This is how the challenge bots were chosen.
- `npm run build-card-back`: draws `public/cards/CardBack.png`, the orb of souls (the landing page's, frozen on one frame) in a stone ring inside the card frame from `../Frames/CardBack.png`.
- `npm run build-tiles`: regenerates the pixel-art textures in `src/assets/tiles/`: marble flagstones, plaza paving, temple steps, columns, plateau rock and the 9-slice UI frames.
- `npm run build-sprites`: trims downloaded sprites in `public/sprites/` and writes their sizes to `src/campaign/sprites.json`. Run it after adding sprites.
- `npm run retext-cards -- <CardId> ...`: reprints a card's rules text on its render after a rules change, using the pixel font traced from the cards. The text comes from `src/game/cards.ts`. The original render is backed up once to `../Prototype/_original/`, and the result goes to `../Prototype` and `public/cards`. A changed Power is fixed by copying the badge from a card showing that number (see `POWER_BEFORE` and `DONOR` in the script). Works for Husk, spell and starter cards; rules text may use either quote style. Cards listed in `scripts/retexted.json` are reprinted on every `npm run build-cards`.
- `npm run build-depth` then `npm run build-scene-layers`: after changing scene art. The first estimates a depth map for each scene with a small depth model (Depth Anything V2, downloaded on first run) into `scripts/out/depth/`. The second picks where creatures and interactables stand in each scene (on the path or further back, smaller with distance) and cuts a foreground layer per spot from the scenery nearer than it, so creatures can stand behind trees and rocks. It writes `public/layers/` and `src/campaign/scene-layout.json`.
- `npm run build-cards`: rebuilds every card render from the untouched originals in `../Prototype/_original/`, so it is safe to rerun. For each card it draws in the remastered illustration from `../CardAssets/Remastered/<Region>/<id>.png` (PixelLab redraws at 2× of the clean source art in `../CardAssets`, drawn under the frame using a mask learned from the cards that share that frame), turns the Soul Value the right way up (the physical cards print it upside down), and reprints the rules text on cards listed in `scripts/retexted.json`. Output goes to `../Prototype` and `public/cards`. Run it again after `sync-cards` brings in new art.
- `npm run build-region-themes`: regenerates each region's UI textures in `src/assets/themes/<Region>/`: the panel and button frames, the ground around the battle board, the Kill Zone edge and the page background, in the region's palette. The board floor tiles and corner objects in the same folders are PixelLab art. `src/themes.css` applies a region's look while you explore it or battle its creatures; Acropolis duels keep the marble.
- `npm run build-mages`: installs the five Soul Mage sprites (PixelLab) into `public/mages/` and builds each one's soul, a translucent purple glowing copy (`<id>-soul.png`).
- `npm run sync-cards`: re-copies the rendered card PNGs from `../Prototype` (and `../Frames/CardBack.png`) into `public/cards`. Run it after updating card art.

## What's in it

- **Play Hollowlands**: the full game against 3–7 bots (see below). It saves between phases, so a refresh doesn't lose your game.
- **Card Pool**: all 122 constructed cards, plus the 4 deckbuilding starters behind a toggle. You can search and filter by region or type. Clicking a card opens a zoom view with keyword rules and any constructed adaptation note (cards with a note show a gold `!`).
- **Deck Builder**: decks are 20 cards with at most 3 copies of each card. It includes 5 read-only starter decks (Goblin Horde, Bloodflats Reapers, Murk Stalkers, Frozen Peaks, Drowned Vast). You can duplicate them or make your own.
- **Challenge bots** (`CHALLENGE_DECKS` in `src/game/decks.ts`): five tuned decks under the constructed setup, each a different plan: Fae Spellweavers (spell discounts, Allure walls, removal), Blood Covenant (sacrifice and resurrection), Dragon Roost (three dragons behind Unicorns), Frozen Court (Snow Hag Allure defence, Arctic Wind, Pitfall) and Shadow Ambush (Stealth and Ambush). They were picked from about 35 candidate decks by round robin. In the final round their average win rates against the field were 88, 73, 65, 65 and 52%. The starter decks scored 9 to 21%. Beating one marks it ✓ in your career record (`Career.challenges`).
- **Play vs Bot**: pick your deck, the bot's deck and who goes first. The bot is greedy: for each possible action it plays the action out on a copy of the game and picks the best-scoring result. It uses the same approach to decide on battle spells.

## Rules as implemented

These come from the constructed turn structure in `Hollowlands.pdf`. Where the doc was silent I made a call; each one is easy to change in `src/game/engine.ts`.

| Topic | Decision |
|---|---|
| Deck / hand | 20 cards, ≤3 copies. You start with 5 cards and refill your hand to 5 at the start of each of your turns. |
| Spell Pool | At the end of every turn, spells left in either player's hand move to their Spell Pool, a second hand that doesn't count toward the 5. You can cast spells from your hand or your Spell Pool. Hand effects (Mind Seize, Condemn, Drown from hand) only see the main hand. |
| Empty deck | Decks are shuffled once at the start of each match. Purgatory is never shuffled back in (`RECYCLE_PURGATORY = false` in `src/game/engine.ts`): once your deck is empty you stop drawing. This applies to everyone, wild Husks included. Whirlpool still shuffles Purgatory into your deck. |
| Turn | Draw → Cast (any number of spells) → Move (one creature, *or* a Command) → Summon (one creature to an empty back-row space). Phases only go forward. |
| Souls | A creature that dies becomes a Lingering Soul worth its purple gem. Paying for a spell spends the set of soul cards that overpays least, and spent souls go to Purgatory. |
| Damage | Damage doesn't change Power. A creature dies once the damage on it reaches its Power. All damage heals at the end of every turn. |
| Battle | The attacker casts at most one battle spell, then the defender does. Lower Power dies (both on a tie). If the defender dies, the attacker takes its space. |
| Kill Zone | Moving forward off the enemy back row wins the game (`WIN_POINTS = 1` in `src/game/engine.ts`; raise it to go back to a points race). A draw is declared after 80 turns. |
| Horde | +N Power only when the stack has 2 or more cards (a lone Goblin Warrior stays at 2). The whole Horde dies in battle; only the top card dies to spells or abilities. |
| Allure | Measured by grid distance. The Kill Zone counts as the space just past the back row, so an Allure creature in your back row can stop enemies from scoring past it. |
| Stealth | A face-down creature's abilities are off until it flips. Its Summon effects (including Cannibalize) fire when it flips. |
| Bind | Puts a random matching card from the pool into your Purgatory. |

About 15 cards reference deckbuilding systems (the Acropolis, Wilderness Regions, Bind costs). Each one has a `note` in `src/game/cards.ts` saying how it plays in constructed. Some are vanilla bodies for now (Goblin Lord, Frozen Fae, Mist Fae…). Others were adapted: Interupted Hybernation swaps with a card from your hand, and Primeval Dragon casts a spell from your hand for free.

## Your Soul Mage

Pick one of five Soul Mages when you start a game, or later on the Character screen: the Ashen Oracle, Crimson Revenant, Thornwitch, Frost Seer or Tide Caller. The choice is cosmetic and saved in the browser. The **Character** button (top of the game screen) opens your mage on the left with three tabs: **Deck** (build your 20), **Skills** (the skill tree) and **Soul Mage**. In creature battles your mage's purple soul stands to the left of the board and the creature to the right. In Acropolis duels it's your mage against theirs.

**Skill tree** (`src/campaign/skills.ts`, a starter design): skill points from the wilds buy perks for the rest of the game. Each branch has three tiers costing 1, 2 and 3 points, and each tier needs the one before it.
- **Wellspring:** +1 starting soul, another +1, then immunity to Drained.
- **Binder:** binding costs 1 less, lose only half of a lost wager, then binding costs 1 less again.
- **Seeker:** an extra spell choice from shrines, immunity to Hexed and Weary, then +1 Power in creature challenges.

Bots spend their points too.

## The bots

- **Matches** (`src/game/bot.ts`): the bot plans whole turns on copies of the game. Each spell it might cast is judged by the best move and summon that can follow. The strongest few plans are then tested against the opponent's best reply. Its position score knows that one creature crossing wins: a creature that can reach its Kill Zone next turn is treated as decisive, so the bot races its own threats and kills or blocks the opponent's.
- **Drafting and deckbuilding** (`src/game/deckcraft.ts`): measured card strength (`src/game/card-ratings.json`) plus synergy with what's already chosen. That means Horde tribes, roughly 30% spells, and enough Soul Value among the creatures to pay for the spells.
- **Wild creature decks** (`creatureDeck` in `src/campaign/regions.ts`): each creature's 10-card deck follows a plan read from its card. Rush gets fast attackers and combat spells. Soul engine gets high-soul creatures, sacrifice outlets and big spells. There are also Horde, Stealth, Drown, Defender and Spellcaster plans.
- **Benchmarks** (skipped in normal test runs):
  - `BENCH=1 npx vitest run src/bench/bot-strength`: the bot against the frozen pre-rework bot (`src/bench/bot-legacy.ts`).
  - `BENCH=1 npx vitest run src/bench/draft`: new drafting and deckbuilding against the old, with the same pilot.
  - `RATE=1 GAMES=4000 npx vitest run src/bench/card-ratings`: re-measures card ratings after card changes.
  - `SHOW=1 npx vitest run src/bench/show`: prints every creature deck.
  
  Results go to `scripts/out/bench.txt`.

## The full game

1. **Draft.** Everyone drafts 3 packs of 7 random Acropolis cards. Each pack has a rare slot, which holds a rare (Basilisk, Djinn, Goblin Lord, Fae Matron or Wrath) 25% of the time and another creature otherwise, plus 2 spell slots and 4 creature slots. Every slot is drawn independently, so a pack can contain duplicates. Packs pass left, right, left. Your 21 picks are your starting collection, and you build a deck of exactly 20 from it. Every card you bind or find joins your collection. The Deck button (top of the screen, any phase) lets you rebuild your 20 at any time, and battles and duels need a full 20. Bots rebuild theirs automatically.
2. **Run.** Each round your soul goes into the wilds with 10 soul energy. The world is 60 hand-linked landscape scenes, 15 per region. Every scene has paths off its left and right edges, some have a path into the distance, and border scenes lead into neighbouring regions. Each path costs 1 soul.
   - **Husks** (1–3 per scene, stronger ones rarer, never the same one twice in a scene, and ones already met this run are much less likely to turn up again; unseen interactables are also offered first): bind outright for a cost that scales with Power: 1 + Power×1.2, +1 for a big Lingering Soul (3+), +1 for broadly useful keywords (Rush, Nimble, Allure, Nullify), +1 for generic strength (Power 3+ with no tribal or setup text), −1 for weak or niche cards (tribal, Drown, Ambush, Death and similar), +2 for the four avatars. Costs run from 1 to 16. Or wager soul energy (up to the binding cost) and duel their 10-card themed deck, once per creature. Win, and you keep the wager and the binding cost drops by the amount wagered (binding automatically if it reaches 0). Lose, and the wager is gone.
   - **Interactables** are the main source of spells. Shrines sell a choice of spells. Trials need a spell of a school (fire, frost, tide, blood…) in your deck, or a risky "force it". Champion scenarios make you risk a creature from your deck against a randomly revealed one, and you lose it if you lose. Searches roll a table of good and bad outcomes. Gambles stake soul for double.
   - Rewards: spells, soul energy, skill points (for the coming skill tree), deck trimming. Penalties: lost soul, a lost card, and the debuffs Hexed (+1 binding cost this run), Weary (+1 path cost this run) and Drained (−2 soul next run).
3. **Duels.** When everyone's soul energy is spent, players pair off against opponents they haven't faced (a bye if the count is odd). Winners get a champion point.
4. **Champion and prize packs.** The first to 3 points wins. Ties at 3 play a knockout standoff. Then everyone opens prize packs: the Champion picks 3, everyone else one per champion point. There are 5 pack types, the Acropolis and the four regions. Each pack holds 3 cards: a creature first, then two slots that are each a spell half the time, otherwise a creature. Every slot has a 2.5% chance to be the set's rare instead (the Acropolis's five rares, or the region's avatar of despair and its dragon). Your cards go into the permanent collection (`localStorage`), meant for the main-menu deck builder. Bots open theirs too, shown in the log.

Numbers I chose (binding costs, wager discount, scenario odds) live in `src/campaign/regions.ts` and `src/campaign/scenarios.ts`.

## Layout

```
src/game/types.ts    data model (pure JSON state, so the bot can clone it)
src/game/engine.ts   rules: turns, movement, battles, death and triggers
src/game/cards.ts    all card stats + effects (transcribed from ../Prototype renders)
src/game/decks.ts    deck validation, starter decks, localStorage
src/game/bot.ts      heuristic choices + one-step lookahead turn planner
src/campaign/campaign.ts   the full game: draft, runs, scenarios, bots, duels, champion
src/campaign/world.ts      the 60 linked scenes and their art prompts
src/campaign/scenarios.ts  interactables, spell schools, rewards, debuffs
src/campaign/regions.ts    creature pools, binding costs, creature decks
src/ui/*             React screens (game, Card Pool, Deck Builder, Play/Match)
public/regions/      scene art (PixelLab)
public/sprites/      creature and interactable sprites (PixelLab)
```

To add a card, drop its render into `../Prototype/<Region>/` and run `npm run sync-cards`. Then add one `cr(...)` or `sp(...)` entry to `cards.ts`, using the file name as the id.
