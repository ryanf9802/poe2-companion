// Skill gem copies are real captures from the game (2026-12-15). Everything marked "plausible" is hand-written from the
// wiki and the skill gem format: no copy of a support gem exists yet (a support in a socket can't be copied), so confirm those
// against a real one when one is captured.

/** Real: a buff with a Spirit reservation, level 13, no level breakdown. */
export const GEM_HERALD_OF_BLOOD = `Item Class: Skill Gems
Rarity: Gem
Herald of Blood
--------
Buff, Attack, Persistent, AoE, Physical, Herald, Payoff
Level: 13
Quality: +5% (augmented)
Reservation: 30 Spirit
--------
Requires: Level 52, 51 Str, 51 Dex
Requires: Any Martial Weapon
--------
Sockets: G G G
--------
While active, Bleeding deals increased damage and killing an enemy with Blood Loss will cause a bloody explosion that deals Physical Attack damage to surrounding enemies. This damage is not based on your Weapon, but is partially based on their accumulated Blood Loss.
--------
Explosion
--------
58 to 88 base Physical Damage
Can't be Evaded
Explosion radius is 1.5 metres
Deals 16% of exploded enemy's Blood Loss
as unscalable Physical Attack Damage
--------
Buff
--------
Buff grants 19% increased Magnitude of Bleeding you inflict
Enemies with Blood Loss you kill explode
--------
Skills can be managed in the Skills Panel.`;

/**
 * Plausible (hand-written in the layout of the real Bloodied Blade copy): Sandblast at level 14 with 3 support sockets, as in the
 * conversation of #98. The tags and numbers are not checked against a real copy.
 */
export const GEM_SANDBLAST = `Item Class: Skill Gems
Rarity: Gem
Sandblast
--------
Attack, Sword, Melee, Strike, AoE, Sustained, Physical, Duration, Conditional
Level: 14 (augmented)
13 Levels from Gem
+1 Level from Global Modifiers (augmented)
Quality: +0%
Cost: 30 Mana
--------
Requires: Level 52, 51 Str, 51 Dex
Requires: One Hand Sword, Two Hand Sword
--------
Sockets: G G G
--------
Strike the ground with your sword, kicking up a blast of sand that deals damage in a cone and blinds enemies.
--------
Skills can be managed in the Skills Panel.`;

/** Real: an attack with a cost, level 14 split into 13 from the gem and +1 from global modifiers, and two weapon types. */
export const GEM_BLOODIED_BLADE = `Item Class: Skill Gems
Rarity: Gem
Bloodied Blade
--------
Attack, Sword, Melee, Strike, AoE, Physical, Channelling
Level: 14 (augmented)
13 Levels from Gem
+1 Level from Global Modifiers (augmented)
Quality: +5% (augmented)
Cost: 38 Mana
Added Attack Time: +0.50s
Attack Damage: 140%
--------
Requires: Level 52, 51 Str, 51 Dex
Requires: One Hand Sword, Two Hand Sword
--------
Sockets: G G G G
--------
Whirl forward and perform two slashing Strikes. Hitting a Parried target Consumes the Debuff to cause an explosion of gore that inflicts Bleeding, and expending a Frenzy Charge to use this Skill causes the explosion from every target Hit. Holding down the Skill places you in Ready Stance, or Blood Stance if it Consumed Parried or expended a Frenzy Charge.
--------
Bloodied Blade
--------
Strikes
--------
+0.8 metres to Melee Strike Range
Performs an additional main hand Hit while Dual Wielding
--------
Explosion
--------
Attack Damage: 173%
--------
Inflicts Bleeding
Explosion radius is 1.5 metres
--------
Ready Stance
--------
Channel to maintain a readied stance that causes many Sword Skills to have stronger effects. Most Skills end Ready Stance when used, but Warcries and Marks can be used while maintaining Ready Stance.
--------
--------
Skills can be managed in the Skills Panel.`;

/** Plausible: a tiered support. The class and tag are guesses from the wiki ("Support Skill Gem", "Tags: Support"). */
export const GEM_SUPPORT_EFFICIENCY_II = `Item Class: Support Gems
Rarity: Gem
Efficiency II
--------
Support
Level: 1
--------
Requires: Level 24
--------
Supports any skill, making it cost less. Cannot support skills which reserve Spirit.
--------
Supported Skills have 25% less Cost
--------
Skills can be managed in the Skills Panel.`;

/** Plausible: the same support copied with the class and the tag the other way round (the class is not what we guessed). */
export const GEM_SUPPORT_ODD_CLASS = `Item Class: Gems
Rarity: Gem
Bleed I
--------
Support, Attack
Level: 3
--------
Requires: Level 8, 20 Str
--------
Supports Attack Skills, giving them a chance to inflict Bleeding.
--------
Supported Skills have 15% chance to inflict Bleeding`;

/** Real copy with its Sockets line removed: a skill with no support sockets. */
export const GEM_NO_SOCKETS = GEM_HERALD_OF_BLOOD.replace(/^Sockets:.*\n--------\n/m, "");

/** Plausible: a gem class and layout we have never seen. Nothing says skill or support. */
export const GEM_UNEXPECTED = `Item Class: Uncut Gems
Rarity: Gem
Uncut Skill Gem
--------
Item Level: 5
--------
Right click this item then left click a gem to combine them.`;
