// Hand-written samples in the PoE2 copy format, built on real bases and tiers
// from game data 1.0.0.4. Real captures from the game (#2) go in captured/.

/** Rippled Longsword: (18-38 base + 9-15 flat) × (1 + 67% + 20% quality) = 50-99, 0.8 s × 1.05 speed. */
export const RARE_SWORD_SIMPLE = `Item Class: Two Hand Swords
Rarity: Rare
Morbid Saw
Rippled Longsword
--------
Quality: +20% (augmented)
Physical Damage: 50-99 (augmented)
Critical Hit Chance: 8.00%
Attacks per Second: 1.31 (augmented)
--------
Requires: Level 33, 42 (augmented) Str, 42 Dex
--------
Item Level: 34
--------
67% increased Physical Damage
Adds 9 to 15 Physical Damage
+11 to Dexterity
5% increased Attack Speed
--------
Corrupted`;

/** Same sword with a hybrid phys/accuracy prefix: 67% + 22% + 20% quality → 56-111. */
export const RARE_SWORD_ADVANCED = `Item Class: Two Hand Swords
Rarity: Rare
Morbid Saw
Rippled Longsword
--------
Quality: +20% (augmented)
Physical Damage: 56-111 (augmented)
Critical Hit Chance: 8.00%
Attacks per Second: 1.31 (augmented)
--------
Requires: Level 33, 42 Str, 42 Dex
--------
Item Level: 34
--------
{ Prefix Modifier "Wicked" (Tier: 6) — Damage, Physical, Attack }
67(65-84)% increased Physical Damage
{ Prefix Modifier "Polished" (Tier: 7) — Damage, Physical, Attack }
Adds 9(7-11) to 15(14-21) Physical Damage
{ Prefix Modifier "Journeyman's" (Tier: 7) — Damage, Physical, Attack }
22(20-24)% increased Physical Damage
+30(21-46) to Accuracy Rating
{ Suffix Modifier "of Skill" (Tier: 8) — Attack, Speed }
5(5-7)% increased Attack Speed
{ Suffix Modifier "of the Lynx" (Tier: 7) — Attribute }
+11(9-12) to Dexterity
{ Suffix Modifier Unrevealed }
Unrevealed Desecrated Modifier`;

/** Leather Vest: (30 base + 40 flat) × (1 + 30% + 10% quality) = 98 evasion. */
export const RARE_VEST = `Item Class: Body Armours
Rarity: Rare
Grim Shell
Leather Vest
--------
Quality: +10% (augmented)
Evasion Rating: 98 (augmented)
--------
Requires: Level 16
--------
Item Level: 20
--------
+40 to Evasion Rating
30% increased Evasion Rating`;

export const MAGIC_RING = `Item Class: Rings
Rarity: Magic
Glinting Iron Ring of the Lynx
--------
Requires: Level 11
--------
Item Level: 25
--------
Adds 1 to 4 Physical Damage to Attacks (implicit)
--------
Adds 2 to 3 Physical Damage to Attacks
+8 to Dexterity`;

export const UNIQUE_BOOTS = `Item Class: Boots
Rarity: Unique
Bramblejack
Leather Boots
--------
Evasion Rating: 48 (augmented)
--------
Requires: Level 5
--------
Item Level: 12
--------
+20 to Evasion Rating
10% increased Movement Speed
--------
"A sample of flavour text."`;

/** A Str/Dex (armour and evasion) helmet on a real base: what a level 64 character might be wearing. */
export const RARE_HELM = `Item Class: Helmets
Rarity: Rare
Doom Crown
Gallant Helm
--------
Armour: 169
Evasion Rating: 153
--------
Requires: Level 61, 62 Str, 62 Dex
--------
Item Level: 62
--------
+78 to maximum Life
+22% to Fire Resistance
+9% to Cold Resistance`;

/** RARE_SWORD_SIMPLE without the corruption: the same item, with upgrades to offer. */
export const RARE_SWORD_OPEN = RARE_SWORD_SIMPLE.replace("\n--------\nCorrupted", "");
