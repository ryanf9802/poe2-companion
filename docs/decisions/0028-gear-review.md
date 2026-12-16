# 0028: Gear reviews: the set is worked out in code

- **Status:** proposed
- **Date:** 2026-12-15
- **Issue:** #106
- **Builds on:** [0003](0003-versioned-game-data.md), [0016](0016-ask-first-panel.md), [0022](0022-game-data-tables.md), [0025](0025-market-filters.md)

## Context

The first outside player of 0.1.0 sent twelve items with "any glaring fixes?". The model got twelve separate items and had to add them up itself: it suggested swapping the amulet, said cold resistance was low and that the charms' item level was low. It missed that the resistances were far below the cap, that the body armour and both rings had no life, that a ring's modifiers did nothing for a physical build, that three pieces had no rune socket, and that no belt or life flask had been sent. It ignored the build saved in Settings, and in the follow-up it ignored the numbers he gave from his character sheet.

## Decision

- **`src/engine/loadout/` looks at a set of items as a whole** (pure; the answer layer's `src/answer/review.ts` decides when and puts it together). Per piece: its slot (rings and charms counted, two pieces for one slot noted); then totals with each piece's share: elemental and chaos resistance, flat and increased life, attributes, armour, evasion, energy shield, movement speed, Spirit. Lines are read as the game words them (the sign of "-10% to all Elemental Resistances" is kept), runes and implicits count, charms and flasks don't (they only count while active). A slot with no piece is "not among the items you sent", never "empty".
- **Resistances against the cap.** The player's own numbers from their character sheet win; otherwise the sum of the items less the area's penalty, said to be from these items only, without passives. The cap (75%), the penalty (-10% per act after the first, -60% at endgame) and which items an Artificer's Orb can add a socket to are not in the game data, so each is one constant in `rules.ts` with the wiki page it comes from (as the socket orbs are in 0022). Without a known area the endgame's penalty is assumed and said so; the area is not read from the log yet.
- **Sockets.** A piece that could have a socket and shows none (not corrupted, not unique) is listed as "an Artificer's Orb could add one", empty ones are counted from the copy (sockets less rune lines). The data holds no maximum per base, so the review never says how many fit.
- **Weak pieces and dead modifiers.** A rare is weak when at least half its modifiers are three tiers or more below the best its item level allows (the copy's tier where the base isn't in the data), or has two modifiers or fewer. A modifier is dead for the build only in clear cases: a damage type the build doesn't deal, a spell modifier on an attack build and the reverse, attack modifiers on a minion build, projectile modifiers on a melee build, and never power: light radius and item rarity. Damage tags come from the build line and the tags of the skills it names in the game tables. Mana and a different defence type are never faulted.
- **Problems are ranked by rule, not by the model:** uncapped elemental resistance, missing life, dead modifiers, missing sockets, low-tier pieces, charms and flasks last. Each has a one-line reason and the cheapest fix. Pieces worth keeping (high life, movement speed, corrupted) are listed, and a piece that costs resistance (the unique amulet) is listed with what it gives, so the model can weigh them in points.
- **When it runs.** Four or more items from different slots in one question, or an explicit review request (or numbers about the character) with that many already in the thread. The numbers the player states ("my fire res is 25", "2400 life") are read by `sheet.ts`, win over the sums and stay valid for the thread.
- **What the model gets and gives.** The facts go first in the message, the build at their top; the compact item lines stay. A review is answered at about 150 words: a bold verdict naming the biggest problem, a ranked list of 3 to 5 fixes, one line on what to keep, a question only for missing slots. The Market card for the first piece to replace is built in code from what the review found short (resistances, life) and added to the answer whether or not the model places its marker.
- **Search.** A review searches on its own words and its top problem ("Resistance"), several items on the question's own words, never on the items' names and classes (they attached a page per charm).

## Amended after the first live runs (#106)

- **Runes are counted from the augments table.** Equal rune lines merge in the copy ("28% increased Physical Damage" is two Lesser Iron Runes of 14%), so the number of runes is worked out from the values the table gives for that kind of item, and a socket is called empty only when every way of reading the lines agrees; otherwise nothing is said about it. Runes are suggested per kind of item from the table (resistance runes on armour, the fitting damage rune on weapons) with the real effect and the level they need, the elements spread over the pieces by the size of the gap. A low rune that a better one of its kind could replace is listed (the wiki's Augment page: augments can be socketed into corrupted items and a socketed one can be replaced by another, the old one being destroyed).
- **Open affixes.** The review lists the pieces that still have an open prefix or suffix, or says that none has, and the advice follows: no "add a resistance modifier" when nothing is open.
- **Item sums are not the player's resistances.** Without their numbers the review says resistances look far short, gives the gear total with the area's penalty and asks for the three numbers from the character screen; with them the first line of the answer carries them and the gap (put there by code if the model leaves them out). The area comes from the log's act or, from the endgame's lowest area level on (read from the game tables), the endgame; otherwise it is assumed to be the endgame's and the facts say so.
- **The Market card asks for what an ordinary item at the level has:** life at the middle tier is the one must-have, single resistances are nice-to-have, and a total elemental resistance of two middle-tier rolls stands for them.
- **Dead modifiers on several pieces are one problem**, listed together with the piece to replace first.

## Consequences

- The numbers in a review are exact and consistent (hand-checked against the real set in the tests); the model chooses words.
- The area penalty is an assumption until the area's act is passed in; a player who gives their sheet numbers gets exact gaps.
- Dead-modifier rules are conservative: some real mismatches (a physical build with a flat elemental ring) are only named when the build says so, and a build line with no damage in it judges nothing but light radius and rarity.
- A set with a missing slot makes the model ask a question, so a review can end with one.
