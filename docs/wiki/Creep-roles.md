`src/roles/`, `src/tasks.ts`, `src/pools.ts`. Three roles: generic **workers**, and the Stage 2
specialists **miner** and **hauler**. Every creep acts only on its task.

Creep memory is just `{ role, homeRoom, currentTask?, nextTask? }`.

| Role | Does |
| --- | --- |
| worker | Runs one task at a time; when free, the worker pool assigns the next by its conditions |
| miner | Never-ending `infinite_mine` task, set at spawn (source in the task, see [Economy](Economy)) |
| hauler | Own pool: free empty haulers are sent to pickups (closest first), free carrying haulers spend |

## Tasks

A creep's task is a flat object in memory: `{ type, target, since, ...fields }`. `type` picks the logic in
`TASKS` (`src/tasks.ts`), `target` is the target's id, set once at assignment: the creep moves to and
works on that object and never searches again (target gone or invalid: the task ends), `since` the start tick. Other fields are type-specific:
`until` (repair, hits to reach), `x`/`y` (harvest: reserved tile). `reason` says why it was given: the name of the pool condition that assigned it, or `spawn` (miners), `outdated`
(recycling), `hauler pickup` (hauler pool matching), `no source` (a miner that lost its task). No task means the creep is **free**.

Each task's logic has `ended(creep, target, task)` and `run`. A task ends only by its own logic; nothing interrupts it from outside.

| Task | Ends when |
| --- | --- |
| `pickup` | pile gone or creep full |
| `harvest` | creep full (never after a partial harvest) or source exhausted, and the creep has stepped out of range 1 of the source (it gives up its tile and moves away first); or source gone. Works from a reserved tile `x`/`y` next to the source: the deepest free one (longest path from the spawn) first, so crevices fill before the open side and more creeps fit around it. The +1 overflow creep has no tile, paths next to the source and takes a tile once one frees up |
| `take` (container, link, storage, tombstone, ruin) | store empty or creep full |
| `deliver` (spawn, extension, tower, or the controller container) | creep empty, or target needs nothing more (after other carriers' claims; towers are filled to 80%, or full while a dangerous hostile is in the room) or container full |
| `stockpile` (storage; terminal later) | creep empty or storage full |
| `drop_off` (construction site or controller; haulers only) | creep empty (it drops the load once in range) or target gone |
| `emergency_deliver` (spawn or tower below its minimum) | creep empty, target full, or the minimum is met: spawns plus extensions hold 300 (spawn), tower holds 500 |
| `build` | creep empty or site finished |
| `repair` | creep empty or target reached `until` (full for non-decaying structures) |
| `upgrade_controller` | creep empty and the controller link/container empty too (an empty upgrader refills there and stays). Out of range, it walks to a free tile next to the controller container that is in range 3 |
| `infinite_mine` (miners) | never |
| `recycle_self` (target: spawn) | never: the creep is recycled. Drops energy into a spawn or extension it passes |

## Pools and conditions

- The **pools** process (priority 28) runs every free worker through `WORKER_CONDITIONS` (`src/pools.ts`)
  in order. The first condition that passes and finds a target assigns the task. None pass: the creep is
  skipped, stays free and parks 4 tiles from the spawn (bubble 💤 idle).
- A task that ends during the creeps process asks the pool for the next one at once, so no tick is lost.
- Conditions see the creep (position, cargo) and the room (`PoolCtx`): how many workers hold each task
  type.
- "Low" means carrying under 25% of capacity: a low creep runs the gather rules (a gather task then runs
  until full). If nothing is there to gather and it carries some energy, it falls through to the spend rules;
  only an empty creep with nothing to gather stays free.

| # | Condition | Task |
| --- | --- | --- |
| 0 | Empty, ticks to live under 2 × range to the spawn + 60 | recycle_self (even if another creep is already recycling) |
| 1 | Low, the closest dropped energy, tombstone or ruin worth the trip | pickup (drop) or take (tombstone, ruin) |
| 2 | Low, a non-exhausted, not statically mined source has fewer harvesters than free tiles + 1 | harvest |
| 3 | Low, otherwise | take from the closest storage or container with energy |
| 4 | Carrying, damaged tower or spawn | repair (to full) |
| 5 | Carrying, spawns plus extensions under 300 (target: spawn), or a tower under 500 | emergency_deliver |
| 6 | Carrying, a dangerous hostile in the room and a tower not full | deliver (towers only, filled to the brim) |
| 7 | Carrying, an own rampart, planned or kept wall under 5k hits (or under the RCL target if lower) | repair (to the RCL target) |
| 8 | Carrying, fewer than 2 upgraders | upgrade_controller |
| 9 | Carrying, a spawn, tower or extension not full | deliver (closest) |
| 10 | Carrying, a construction site | build (most urgent type, then closest) |
| 11 | Carrying, a damaged non-decaying structure (walls excluded) | repair (to full) |
| 12 | Carrying, a road or container below 60% | repair (to 90%) |
| 13 | Carrying, an own rampart, planned or kept wall below 75% of the RCL target (weakest first) | repair (to the target) |
| 14 | Carrying, a leftover wall in no barrier line marked for dismantling | dismantle (ends when it is gone or the creep is full) |
| 15 | Carrying, below RCL 8 | upgrade_controller |
| 16 | Carrying | stockpile (at RCL 8 the controller takes only 15 energy per tick, so the rest goes to storage) |

Barrier targets are on [Defense and survival](Defense-and-survival#barriers). Leftover walls from earlier owners
are repaired only when they are part of the outer line.

There are no shares and no emergencies: workers take the first rule that applies.

## Lookahead (`nextTask`)

When a worker or hauler gets a task, its next one is planned at once and kept in `nextTask` (same shape).
Each task type says what comes after it: `then: "spend"` (harvest, pickup, take) or `then: "gather"` (deliver,
emergency_deliver, build, repair, upgrade_controller, stockpile, drop_off). The pool's conditions are run as if the
current task had ended at its target, full after gathering or empty after spending.

- A predicted harvest picks the closest source with room and ignores free tiles; the tile is checked and
  reserved only when the task starts. This cuts trips to a far source picked only because it had a free tile.
- Drops, tombstones and ruins are never predicted (they decay); they are found only when the creep is free.
- Delivery targets are only peeked at, not claimed, during prediction.
- Haulers do not predict their next pickup; the hauler pool matches them when they are free.
- Predictions count other creeps' planned `nextTask`s along with current tasks, so caps such as "fewer than 2
  upgraders" hold across plans.
- When `currentTask` ends, the rules the lookahead skips (drops, tombstones, ruins) are checked first if they rank
  above the planned rule; one that finds something worth the trip replaces `nextTask`.
- When `currentTask` ends, `nextTask` is promoted if it still holds: the condition that planned it still
  passes for the real creep (e.g. still fewer than 2 upgraders), target there, not already done for the
  real creep, a controller still ours, a source with energy, not statically mined and with room (then a tile
  is reserved). Otherwise it is dropped and the pool picks a task. Every promotion plans a new `nextTask`.

**Worth the trip** (drops, tombstones, ruins; both pools): the energy the creep can take on arrival (capped by
its free capacity) must be more than 2 × the range walked to it. Arrival is estimated as range × 1.5 ticks. A drop loses
ceil(amount / 1000) per tick; a tombstone or ruin keeps its energy until it expires, then decays as a drop.
Energy other creeps are already heading for is subtracted.

- **Hauler pool**: each free empty hauler first takes the closest dropped energy, tombstone or ruin worth the trip,
  anywhere in the room except hauler drop-offs (range 1 of a construction site, range 2 of the controller: those piles
  are left for workers). Then source containers with 100+ are sorted by amount; each goes to the closest free empty
  hauler while energy is left after what busy haulers will take. Free
  carrying haulers run `HAULER_CONDITIONS`: emergency_deliver, towers to the brim while a dangerous hostile is in the room, deliver to a spawn/tower/extension, deliver
  to the controller container (below RCL 8 only), then stockpile in storage. With nowhere to deposit, a
  hauler takes a `drop_off` task: it carries the load to the most urgent construction site (range 1), else the
  controller (range 2), and drops it there for workers to pick up.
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
  build 🔨, repair 🔧, upgrade_controller ⚡, emergency_deliver 🚨 ("🚨 urgent"), stockpile 📦, drop_off ⬇ ("⬇ drop"), pickup 🫳, take 🔋, idle 💤, recycle_self ♻, shown as emoji plus word (for example "⛏ harvest"; long names are shortened: "⚡ upgrade", "⛏ mine", "♻ recycle"). Bubbles are private unless `Memory.publicSay = true`; `Memory.sayEveryTick = true` shows them every tick.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
