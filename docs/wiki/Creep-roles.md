`src/roles/`, `src/tasks.ts`, `src/pools.ts`. Three roles: generic **workers**, and the Stage 2
specialists **miner** and **hauler**. Every creep acts only on its task.

Creep memory is just `{ role, homeRoom, task? }`.

| Role | Does |
| --- | --- |
| worker | Runs one task at a time; when free, the worker pool assigns the next by its conditions |
| miner | Never-ending `infinite_mine` task, set at spawn (source in the task, see [Economy](Economy)) |
| hauler | Own pool: free empty haulers are sent to pickups (closest first), free carrying haulers spend |

## Tasks

A creep's task is a flat object in memory: `{ type, target, since, ...fields }`. `type` picks the logic in
`TASKS` (`src/tasks.ts`), `target` is the target's id, set once at assignment: the creep moves to and
works on that object and never searches again (target gone or invalid: the task ends), `since` the start tick. Other fields are type-specific:
`x`/`y` (wait: the tile it stands on), `until` (repair, hits to reach). No task means the creep is **free**.

Each task's logic has `ended(creep, target, task)` and `run`. A task ends only by its own logic, or when a
pool erases it in an emergency.

| Task | Ends when |
| --- | --- |
| `pickup` | pile gone or creep full |
| `harvest` | creep full (never after a partial harvest), source exhausted or gone |
| `take` (container, link, storage, tombstone, ruin) | store empty or creep full |
| `deliver` (spawn, extension, tower) | creep empty or target needs nothing more (after other carriers' claims) |
| `build` | creep empty or site finished |
| `repair` | creep empty or target reached `until` |
| `stock` (controller container, storage) | creep empty or target full |
| `upgrade_controller` | creep empty and the controller link/container empty too (an empty upgrader refills there and stays) |
| `infinite_mine` (miners) | never |
| `recycle_self` (target: spawn) | never: the creep is recycled. Drops energy into a spawn or extension it passes |

## Pools and conditions

- The **pools** process (priority 28) runs every free worker through `WORKER_CONDITIONS` (`src/pools.ts`)
  in order. The first condition that passes and finds a target assigns the task. None pass: the creep is
  skipped, stays free and parks 4 tiles from the spawn (bubble 💤 idle).
- A task that ends during the creeps process asks the pool for the next one at once, so no tick is lost.
- Conditions see the creep (position, cargo) and the room (`PoolCtx`): how many workers hold each task
  type, desired shares, whether the spawn starves, whether haulers cover delivery.
- "Low" means carrying under half capacity: a low creep tops up before spending; a gather task then runs
  until full.

| # | Condition | Task |
| --- | --- | --- |
| 1 | Carrying, spawn starving, nobody delivers | deliver |
| 2 | Low, dropped energy | pickup |
| 3 | Low, tombstone or ruin with energy | take |
| 4 | Low, non-exhausted, not statically mined source with fewer harvesters than free tiles + 1 | harvest |
| 5 | Low, energy in storage or a container | take |
| 6 | Carrying, damaged tower or spawn | repair (to full) |
| 7 | Carrying, spawn or a tower needs energy (haulers do not cover, or the spawn starves) | deliver |
| 8 | Carrying, fewer than 2 upgraders | upgrade_controller |
| 9 | Carrying, an extension needs energy (haulers do not cover, or the spawn starves) | deliver |
| 10 | Carrying, builders below share | build |
| 11 | Carrying, repairers below share | repair roads/containers (to 90%) |
| 12 | Carrying, upgraders at share, controller container has room | stock |
| 13 | Carrying, any construction site | build |
| 14 | Carrying | upgrade_controller |

**Spawn starving** means the spawn and extensions together hold less than `min(300, energy capacity)`:
the room can't afford even a basic creep.

An empty creep with nothing to gather passes none (non-energy cargo is not handled yet).

- **Shares** (`allocate`): without haulers, harvest first (free tiles + 1 per unmined source); 1 upgrader;
  the rest split by outstanding work (construction left, repair hits, upgrade as the sink).
- **Hauler pool**: pickups (tombstones and ruins with 50+, spills near sources, source containers with 100+) are sorted by amount; each
  goes to the closest free empty hauler while energy is left after what busy haulers will take. Free
  carrying haulers run `HAULER_CONDITIONS`: deliver, stock the controller container, store in storage.
- **Emergency** (pools process): when the spawn starves with nobody delivering or harvesting, and no free
  carrying worker exists, the fullest busy worker's task is erased; the pool reassigns it at once (condition 1).
  There is no upgrade emergency: a carrying creep reaches condition 8 in the normal order.
- To add behavior, add a condition (and a task type in `TASKS` if needed).
- Delivery targets are sticky claims: a carrier keeps its extension until it is full, and its load counts
  against it for every other carrier.
- Room estimates are cached in the heap for 20 ticks; per-tick task counts are kept in the heap. Every new
  task shows its bubble.
- Harvesting workers pick the open source with the lowest load per free tile, counted from current tasks.
  Each source takes free tiles + 1 harvesters: the extra one keeps pathing to the source and starts
  harvesting as soon as a tile opens.
  With static mining the replacement miner is pre-spawned instead (see [Economy](Economy)).

- Movement goes through `go()` (`src/core/move.ts`): PathFinder paths cached per creep in the global
  heap (not in Memory), one cost matrix per room (structures plus our own obstacle construction sites, which block our
  creeps) cached for 500 ticks or until the structure or site count changes, `moveByPath` to follow. Repaths when the target changes, the creep leaves its path, or it is
  stuck for 2 ticks (then around creeps). Set `Memory.visualizePaths = true` to draw paths
  (dashed white lines, costs CPU, off by default).
- A creep shows an emoji speech bubble only when its task changes: harvest/infinite_mine ⛏️, deliver 🚚, haul 📥,
  build 🔨, repair 🔧, upgrade_controller ⚡, stock 📦, pickup 🫳, take 🔋, idle 💤, recycle_self ♻, shown as emoji plus word (for example "⛏ harvest"; long names are shortened: "⚡ upgrade", "⛏ mine", "♻ recycle"). Bubbles are private unless `Memory.publicSay = true`; `Memory.sayEveryTick = true` shows them every tick.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
