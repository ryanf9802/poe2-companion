# 0029: Passives that fit the build are worked out in code

- **Status:** accepted
- **Date:** 2026-12-17
- **Issue:** #121
- **Builds on:** [0004](0004-answer-pipeline.md), [0009](0009-character-profile.md), [0019](0019-answer-pipeline-and-evals.md), [0022](0022-game-data-tables.md)

## Context

Advice on which passives suit a build was a keyword search by the model: `contains "Fire"`, `contains "Maximum Rage"`. A fire melee build with a two-handed weapon, Rage, Warcries and Ignite got nodes that happened to contain those words; Strike, Warcry, Ignite, Glory, two-handed and area nodes don't, so most of the right ones were never seen, and a node for another weapon or for spells was as likely to be offered. The same gap showed in gear answers: right after explaining that Iron Reflexes converts Evasion to Armour, an answer praised a ring's +177 Evasion. The app had both facts and never put them together. "Exact over estimated" says the code works the shortlist out and the model explains it.

What the app knows of a build is less than it once did: no saved skills or gear (0009, #85). It has the build line the player wrote, the class and ascendancy from the log, and what is in the question (skills it names, items attached).

## Decision

- **Facets** (`src/engine/build/facets.ts`): the build as a list of facts, each with where it came from: kinds of damage, kinds of skill (attack, spell, melee, Strike, Slam, Warcry, projectile, minion, totem, shapeshift...), weapon class and hands, shield, mechanics (Rage, Glory, Ignite, Bleeding, charges, Infusions...), defences, and the keystones the build line names. Sources: the build line, the skills it names (their tags and what their own text names), the ascendancy (a mechanic two or more of its passives are about counts as half a fact), a weapon attached to the question (only while the build line names no weapon: it may be one the player is only looking at), and, as a hook for a future Path of Building import, a list of allocated passives (their keystones are facts; they are not offered again; costs count from them). A consequence that follows from a fact (fire damage tends to ignite) is an implied facet and counts half.
- **Matching by stat id** (`src/engine/build/stats.ts`, `match.ts`): the export gives each passive its stat ids (now kept in the tables, schema 5). An explicit table maps the words of an id to facets, and the same table reads the effect text of a passive whose ids say nothing (many ascendancy passives). One rule scores: each facet a stat is about that the build has adds that facet's weight (2 for a kind of damage or weapon, 3 for a named mechanic or kind of skill, 1 for the broad ones; half when implied). Generic stats (life, mana, resistances, attributes, flasks, movement) are defence or utility and never score as synergy. A stat that needs a facet the build lacks does nothing for it and is left out, but only for a respect of the build that is known: a build that names no weapon excludes no weapon, one that names no kind of damage excludes none.
- **Conflicts**: three keystones defeat a kind of stat (Iron Reflexes: Evasion alone; Chaos Inoculation: maximum Life; Resolute Technique: critical bonuses), reported as conflicts, not offered. Other keystones aren't ranked: they define the build.
- **Clusters and cost** (`passives.ts`, `TreeRoutes.costsFrom`/`pathFrom`): matches within three passives of each other form a cluster; its cost is counted by the tree's own connections from the class start (free passives cost nothing, passives on the way are paid once), and clusters are ordered by score over points plus 8. The player's ascendancy is ranked on its own, from its start. Allocated passives are unknown and the shortlist says so; without a class, no cost is given. Each class's start is found through the ascendancies that hang off it (the six starts are shared by two classes each; before, only four classes had one).
- **Exposure**: a `build_passives` tool (the player's build by default; `skills`, `focus`, `limit`, `passives` to judge by name) and, for passive and synergy questions, a shortlist of at most 3,600 characters in a `<build_facts>` block of the first message. Item questions get the modifiers the build rules out, in the same block. The prompt has one rule: recommend from the list, give its reasons and costs, don't search passives by keyword, never praise a modifier the block says does nothing.
- **No external popularity data**: left out pending the maintainer's decision on the sites' terms of use. It would be another input to the score.

## Consequences

- A build's passive list is the same for the same build, and says what it left out and why; a wrong rule is a line in a table with a test, not a model habit.
- The weights, the one-facet minimum and the eight points of slack are first guesses checked by hand against three builds (issue #121); they live in one place.
- The build line is free text: a build that names nothing gets no list, only a note. A weapon, skill or keystone the player never mentions can't be known. Passives for skills used only as a side effect aren't offered unless the build names them.
- Flat Evasion with Iron Reflexes: the keystone's text says it is converted to Armour, so the wording says "no longer acts as Evasion" and claims no more.
- The tables file is rebuilt once (schema 5, about 0.2 MB larger).
