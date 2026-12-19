`src/defense.ts` (towers, safe mode), `src/threat.ts` (pure tower math), `src/barriers.ts` (barrier targets),
`src/construction/defense.ts` and `src/construction/mincut.ts` (the defense layout).

## Room mode

Every creep is **mine**, an **ally's** (`Memory.allies`) or an **enemy's**; there are no neutral creeps. An enemy is
**dangerous** with live CLAIM, ATTACK, RANGED_ATTACK or WORK parts, with HEAL while another enemy is in the room, or
as a power creep. Other enemies (scouts, haulers, a lone healer) are harmless.

- **DEFENSE starts** when an enemy creep or power creep is in the room, the controller is attacked
  (`attackController`), or a non-decaying structure (anything but roads, containers, ramparts) takes damage. The
  last two come from the room event log. An ally who attacks the controller or damages such a structure is removed
  from `Memory.allies` (WARN).
- **DEFENSE ends** when no enemy is in the room, at least 100 ticks have passed, and towers, spawns and barriers
  are all at 80% of their goal (barrier goal: the RCL target, the same for every line).
- The start tick is `Memory.rooms[room].defense`. A room in DEFENSE is a critical room for the CPU budget, and
  haulers fill its towers to the brim.

## Towers

- **Hostile sightings:** each new enemy is logged once as a WARN (owner, body such as `2W 1C 3M`, boosts,
  position). When the room clears, an INFO line says how long it took.
- **Attack order** (`pickAttack` in `src/threat.ts`, one target per room for focus fire, picked every tick):
  killable within 2 ticks, then targets my own creeps hit last tick, then most HEAL, then most damage output, then
  soonest dead. Time to kill counts enemy healing in range and boosted TOUGH.
- **Hold fire:** a target the towers cannot out-damage is skipped unless my creeps focus it. A WARN says so every
  20 ticks.
- Heal and repair pick the lowest share of the goal, count what other towers already add this tick, and stay
  locked on one target per tower for 10 ticks or until the goal is reached.

Each tower does the first step that applies.

**DEFENSE:**

1. Attack dangerous enemies with CLAIM.
2. Repair towers and spawns below 10% hits, up to 10%.
3. Attack dangerous enemies within 5 tiles of a tower or spawn.
4. Attack dangerous enemies within 5 tiles of the controller.
5. Heal my and allied combat creeps (ATTACK, RANGED_ATTACK, HEAL) below 80%, up to 80%.
6. Attack dangerous enemies.
7. Repair barriers below 10% of their goal, up to 10%.
8. Heal any friendly creep below 80%, up to 80%.
9. Stop if the tower is below 50% energy.
10. Attack harmless enemies.
11. Repair towers, spawns, and barriers within 10 tiles, up to their goal.
12. Heal any friendly creep to full.

**PEACE:**

1. Repair towers and spawns below 10% hits, up to 10%.
2. Repair barriers below 10% of their goal, up to 10%.
3. Heal any friendly creep to full.

Workers do all other repair (roads, containers, damaged structures, barrier upkeep).

## Defenders

`src/combat.ts` (behavior), `defendersWanted` in `src/threat.ts` (how many), role `defender`.

- **When:** only while towers do not cope: a dangerous enemy is in the room, safe mode is off, and the towers
  (with energy) cannot out-damage any dangerous enemy after its healing. With no towers (RCL 1-2) that is every
  dangerous enemy. Towers that handle invaders alone mean no defenders, so no energy is spent on them.
- **How many:** one per two dangerous enemies, and enough damage (unboosted ATTACK 30, RANGED_ATTACK 10 per part)
  to beat the enemies' total HEAL, at most 3 per room. Spawned right after recovery, before miners. The first
  goes out with the energy there once half the capacity is filled; more wait for full capacity.
- **Target:** the towers' focus-fire pick if towers can hurt one, else the closest dangerous enemy. Melee hits the
  target if adjacent, else the weakest adjacent enemy; ranged uses `rangedMassAttack` when its summed damage
  (10/4/1 at range 1/2/3) beats one `rangedAttack` (10), else shoots the target or the weakest in range 3.
  Their hits put the target in the towers' focus set, so towers fire on it even when they could not win alone.
- **Rampart hugging:** a defender stands on the free own rampart (not under a spawn, tower or other obstacle)
  closest to the target, ties to the one closest to itself, as long as it is within 3 of the target; otherwise
  it chases the target.
- **No enemy left:** waits within 3 of the spawn (or stays on its rampart). Once the room is back in PEACE it is
  recycled at the spawn for part of its energy.

## Safe mode

Last resort, when all of these are true: a dangerous enemy is in the room, a spawn or tower is damaged, towers have
no energy or no dangerous target they can out-damage, and safe mode is available and not on cooldown.

## Defense layout

Planned once per room (when the CPU bucket is at least 3000) and saved with the room plan in segment 91:

1. **Outer line (min-cut):** the fewest tiles that close every path from an exit to the core: the spawn, every
   extension, tower and storage slot planned for RCL 8, and the tiles next to the controller. Sources and minerals
   are not walled in; container and link tiles never hold a barrier. Terrain walls, the leftover constructed walls
   and existing ramparts count as already closed, so the line only fills the gaps. Repeating "path from an exit,
   wall its narrowest point" until no path is left ends in the same place; the min-cut gets there in one pass.
   Among equally narrow spots it takes the one nearest the exit. Barriers stand only 2+ tiles from the edge.
   Leftover walls that face the outside once the cut is closed are part of the line and repaired to the target
   like planned walls. Leftover walls that bound an inner line's pocket are kept at the same target. Leftover
   walls in no line with at most 20k hits are removed with `destroy()` (`dismantleWalls`, RCL 2; free, no creep
   time, never with hostiles in the room) so paths get shorter; bigger ones stay.
2. **Exit roads:** a road from the spawn to each exit side, built before any wall or rampart is placed. Where a road crosses a line the tile gets a rampart
   (own creeps pass); every other line tile gets a wall (walls do not decay).
3. **Inner lines:** `Memory.barrierLines` lines in all (default 2), so every path from an exit to the core crosses
   one barrier per line. Each inner line is, per entrance (a group of touching tiles of the line before), the cut
   again from that entrance inward with every line so far closed, nearest the line before but with at least 2 free
   tiles between them (attackers in the pocket stand in tower fire). An entrance with no room for the next line
   before the core gets no further line there. Each inner line is placed once the one before it and the core
   ramparts are built, and kept at a quarter of the hits target.
4. **Controller ring:** a separate structure, not a barrier line: walls on every free tile next to the controller
   (not terrain, not the controller container or link, which are planned at range 2-3), so no claimer or attacker
   reaches it without breaking a wall. A road tile gets a rampart instead. Placed with the outer line, skipping the
   access check, and kept at the same target as the other lines.
5. **Tower spots:** among planned slots within range 4 of the spawn (refills stay short and the core gets full fire), greedily the spot that maximises the
   weakest combined tower fire over the outer line and the spawn. Extensions and storage skip these spots.
6. **Core ramparts:** on spawn, towers, storage and terminal.

Plans carry a planner version (`DEFENSE_VERSION`) and the line count; a plan from an older planner or for another
`Memory.barrierLines` is redone once. Built walls and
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

The `nukeDetection` process scans owned rooms every 100 ticks (`FIND_NUKES`). Each incoming nuke is logged as a
WARN with its launch room, landing tile and landing tick, and stored as `"x,y,landingTick,launchRoom"` in
`Memory.rooms[room].nukes` and in the stats segment (`rooms[room].nukes`), so the hourly emergency check
sees it. There is no automatic response yet (planned in Stage 4: extra ramparts in the
blast radius, evacuating creeps before impact, pausing construction in the radius).
