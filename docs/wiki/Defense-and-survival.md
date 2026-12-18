`src/defense.ts` (towers, safe mode), `src/threat.ts` (pure tower math), `src/barriers.ts` (barrier targets),
`src/construction/defense.ts` and `src/construction/mincut.ts` (the defense layout).

## Towers

Every tick, for every owned room:

- **Hostile sightings:** each new hostile creep is logged once as a WARN (owner, body such as `2W 1C 3M`,
  boosts, position), so it reaches the segment 92 ring that the hourly emergency check reads. When the room
  clears, an INFO line says how long it took.
- **Focus fire:** all towers shoot one target. Threat classes: healers first, then attackers, ranged attackers
  and dismantlers (WORK), then claimers. Harmless creeps (scouts, haulers) are shot only while every tower is
  above half energy. Within a class, the target that dies soonest goes first.
- **Hold fire:** a target is skipped when the combined tower damage at its range (600 at range 5 or less, down to
  150 at 20+), after boosted TOUGH parts, is no more than what hostile healers next to it (full) or within 3
  (a third) heal back, boosts included. If nothing is worth shooting, towers heal and then repair the weakest
  barrier while above 300 energy, and a WARN says so every 20 ticks.
- **No hostiles:** heal the closest hurt own creep; above half energy, repair the closest non-barrier structure
  below 75%; then any rampart about to be lost (under 5k hits), at any range; above 70% energy, barriers below
  75% of the target within range 10 (tower repair is weak at range, so creeps do the far ones).
- **Haulers keep towers stocked during an attack:** while a dangerous hostile is in the room, towers are filled to
  the brim (outside fights only below 80%), ahead of spawns and extensions that are not below their minimum.

## Safe mode

Last resort, when all of these are true: a hostile with ATTACK, RANGED_ATTACK, WORK or CLAIM parts is in the
room, a spawn or tower is damaged, towers have no energy or no dangerous target they can out-damage, and safe
mode is available and not on cooldown.

## Defense layout

Planned once per room (when the CPU bucket is at least 3000) and saved with the room plan in segment 91:

1. **Outer line (min-cut):** the fewest tiles that close every path from an exit to the core (planned extension
   slots, spawn, containers, links, tiles next to sources, minerals and the controller). Terrain walls, the
   leftover constructed walls and existing ramparts count as already closed, so the line only fills the gaps.
   Repeating "path from an exit, wall its narrowest point" until no path is left ends in the same place;
   the min-cut gets there in one pass. Barriers stand only 2+ tiles from the edge. Leftover walls that face the
   outside once the cut is closed are part of the line and repaired to the target like planned walls. Leftover
   walls that bound an inner line's pocket are kept at the inner target. Leftover walls in no line with at most
   20k hits are removed with `destroy()` (`dismantleWalls`, RCL 2; free, no creep time, never with hostiles in
   the room) so paths get shorter; bigger ones stay.
2. **Exit roads:** a road from the spawn to each exit side, built before any wall or rampart is placed. Where a road crosses a line the tile gets a rampart
   (own creeps pass); every other line tile gets a wall (walls do not decay).
3. **Second line (always):** the cut again from the whole outer line inward, with the outer line closed, so every
   path from an exit to the spawn or controller crosses two walls or ramparts. If the core leaves no room behind
   the outer line, the second line protects only the spawn and controller tiles. A third line per entrance (the cut
   again from that entrance's second-line tiles) only where it is at most 7 tiles. To spare income, inner lines are placed only after the outer line and
   the core ramparts are built and storage holds 50k energy, each one only after the one before it, and kept at
   a quarter of the hits target.
4. **Tower spots:** among planned slots within range 4 of the spawn (refills stay short and the core gets full fire), greedily the spot that maximises the
   weakest combined tower fire over the outer line and the spawn. Extensions and storage skip these spots.
5. **Core ramparts:** on spawn, towers, storage and terminal.

Plans carry a planner version (`DEFENSE_VERSION`); a plan from an older planner is redone once. Built walls and
ramparts count as closed when replanning, so existing lines are reused.

E6S27 (planner v1): 22 kept leftover walls (18 of them at 1 hit), 6 to remove (29,36-38 and 45-47,30; 45,30 destroyed by hand as the test), outer line 7 tiles (2 gaps in the top wall line and 5 across the east corridor), inner lines of
4 + 2 + 6 and 5 + 6 tiles.

## Barriers

Barriers are the bot's own ramparts, the walls it planned and the leftover walls it kept in the outer line. Hits target by RCL: 2: 5k, 3: 20k, 4: 50k, 5: 150k,
6: 500k, 7: 1.5M, 8: 3M. Above 150k the target applies only while storage holds 50k energy (income first).
Workers repair a rampart under 5k at once (fresh ramparts start at 1 hit and lose 300 per 100 ticks), and top
up the weakest below 75% of the target before spare upgrading. Rampart decay costs 3 energy per 100 ticks each.

Survival guarantees today:

- Recovery spawning when workers and haulers are gone (see [Spawning](Spawning)).
- Harvesters fall back to build and upgrade, so energy is never wasted and the
  controller keeps progressing (no downgrade while creeps live).
- Process and creep isolation, so a bug in one system does not freeze the colony.

## Nukes

The `nukes` process scans owned rooms every 100 ticks (`FIND_NUKES`). Each incoming nuke is logged as a
WARN with its launch room, landing tile and landing tick, and stored as `"x,y,landingTick,launchRoom"` in
`Memory.rooms[room].nukes` and in the stats segment (`rooms[room].nukes`), so the hourly emergency check
sees it. There is no automatic response yet (planned in Stage 4: extra ramparts in the
blast radius, evacuating creeps before impact, pausing construction in the radius).
