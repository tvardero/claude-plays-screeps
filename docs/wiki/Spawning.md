`src/spawning.ts`. For every owned room with an idle spawn, once per tick, `nextSpawn` picks one creep
(pure function, unit-tested). Priority order is in [Economy](Economy#spawn-priority).

- **Worker body:** `workerBody(energy)`: `[WORK, CARRY, MOVE]` repeated (at most 5 times),
  plus `CARRY, MOVE` when 100+ energy is left. 300 energy gives 1 WORK, 550 gives 2, 800 gives 4.
- **Miner body:** `minerBody`: up to 5 WORK, 1 MOVE, plus CARRY when affordable. **Hauler body:** CARRY+MOVE pairs.
- **Worker target** (one pool, jobs split in [Creep roles](Creep-roles#worker-pool)) is the sum of:
  - harvest need: `ceil(8 / WORK)` per source that is not statically mined, capped by free tiles + 1;
    at least 2 while no source is statically mined.
  - upgrade need: 2 at RCL 1, 3 from RCL 2, 2 once bodies have 4+ WORK; +1 above 50k stored energy, +1 above 200k.
  - build need: 2 when more than 5000 energy of building is left and bodies are small, 1 for less, 1 if roads
    or containers need repair, else 0.
- **Normal:** waits until the room's energy covers the full body (capacity), then spawns.
- **Recovery:** with no workers and no haulers it spawns from whatever energy is there.
- Creep names are role initial plus game time in base 36. Memory holds `role`, `room`, `task` (object, see
  [Creep roles](Creep-roles#task-objects)), `job` for busy workers, and `sourceId` for miners, haulers and harvesting workers.
- **Recycling:** a creep is outdated when its body costs under half of what the room can now afford for its
  role. Outdated creeps do not count toward targets, so up-to-date replacements spawn first. Once the
  up-to-date creeps of that role meet the target on their own (miners: a fresh miner on the same source;
  haulers: enough fresh haulers for the source), the cheapest outdated creep is marked `recycle`, drops
  its energy into the spawn or an extension on the way, and walks to the spawn for `recycleCreep`.
  One creep at a time per room, never during recovery.
