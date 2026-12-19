`src/spawning.ts`. For every owned room with an idle spawn, once per tick, `nextSpawn` picks one creep
(pure function, unit-tested). Priority order is in [Economy](Economy#spawn-priority).

- **Worker body:** `workerBody(energy)`: `[WORK, CARRY, MOVE]` repeated (at most 5 times),
  plus `CARRY, MOVE` when 100+ energy is left. 300 energy gives 1 WORK, 550 gives 2, 800 gives 4.
- **Miner body:** `minerBody`: up to 5 WORK, 1 MOVE, plus CARRY when affordable. **Hauler body:** CARRY+MOVE pairs.
- **Upgrader body:** `upgraderBody`: as many WORK as energy allows (15 at RCL 8, the controller's cap), 1 CARRY,
  1 MOVE per 4 other parts (it walks once, on roads).
- **Defender body:** `defenderBody`: `[ATTACK, ATTACK, RANGED_ATTACK, MOVE x3]` repeated (460 each, up to 8), then
  `[ATTACK, MOVE]` pairs from the rest; combat parts first, MOVE last. 300 energy gives 2 ATTACK, 600 gives 3 ATTACK
  and 1 RANGED_ATTACK. When and how many: [Defense](Defense-and-survival#defenders).
- **Dedicated upgraders:** once the controller container exists and fresh haulers keep it filled. The first spawns
  at once (after workers); one more each time the container still holds 1000+ energy and every upgrader already
  stands on its tile, up to the free stand tiles next to the container (1 at RCL 8). Replaced ahead of time
  (under `parts * 3 + 50` ticks to live). Workers then stop the "fewer than 2 upgraders" rule and do not take
  from the controller container, unless it holds 1000+ energy (then they share it).
- **Haulers wanted** per mined source: CARRY needed for the spawn-to-source path over CARRY per hauler, +1 while
  the source container holds 1000+ energy (haulers also feed the far controller container), at most 3.
  A source with a source link (RCL 5+) wants none: the miner sends its energy by link; +1 only while its container backs up.
- **Worker target** (one pool, tasks assigned in [Creep roles](Creep-roles#pools-and-conditions)) is the sum of:
  - harvest need: `ceil(8 / WORK)` per source that is not statically mined, capped by free tiles + 1;
    at least 2 while no source is statically mined.
  - upgrade need (0 once dedicated upgraders run; then at least 1 worker): 2 at RCL 1, 3 from RCL 2, 2 once bodies have 4+ WORK; plus storage surplus (below),
    +1 while the controller container holds 1000+ energy (upgraders cannot keep up).
  - surplus upgrade (below RCL 8, while dedicated upgraders hold every stand tile and the controller container still
    holds 1000+): +1 worker, +2 while every mined source container also holds 1000+. These workers take from the
    controller container and spend through the normal pool rules (usually `upgrade`).
  - storage surplus (below RCL 8, with or without dedicated upgraders): +1 worker from 50k stored energy
    (`STORAGE_RESERVE`, which barriers keep), +1 per further 50k, at most 3. They gather from storage and upgrade.
  - build need: 2 when more than 5000 energy of building is left and bodies are small, 1 for less, 1 if roads
    or containers need repair, else 0.
- **Normal:** waits until the spawn and every extension are full (energy = capacity), then spawns the full body.
  Only emergencies (no workers and no haulers) spawn earlier, from whatever energy is there.
- **Recovery:** with no workers and no haulers it spawns from whatever energy is there.
- Creep names are role initial plus game time in base 36. Memory holds only `role`, `homeRoom`, `task` (object, see
  [Creep roles](Creep-roles#tasks)). Miners spawn with their `infinite_mine` task.
- **Recycling:** a creep is outdated when its body costs under half of what the room can now afford for its
  role. Outdated creeps do not count toward targets, so up-to-date replacements spawn first. Once the
  up-to-date creeps of that role meet the target on their own (miners: a fresh miner on the same source;
  haulers: enough fresh haulers for the source), the cheapest outdated creep gets a `recycle_self` task (target: the spawn), drops
  its energy into the spawn or an extension on the way, and walks to the spawn for `recycleCreep`.
  One creep at a time per room, never during recovery. Separately, an empty free worker near the end of its
  life (see [Creep roles](Creep-roles#pools-and-conditions), rule 0) always recycles.
