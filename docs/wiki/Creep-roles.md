`src/roles/`, `src/tasks.ts`, `src/pools.ts`. Five roles: generic **workers**, the Stage 2
specialists **miner** and **hauler**, dedicated **upgraders**, and **defenders**. Every creep acts only on its task.

Creep memory is just `{ role, homeRoom, currentTask?, nextTask? }`.

| Role | Does |
| --- | --- |
| worker | Runs one task at a time; when free, the worker pool assigns the next by its conditions |
| miner | Never-ending `infinite_mine` task, set at spawn (source in the task, see [Economy](Economy)) |
| upgrader | Never-ending `infinite_upgrade` task, set at spawn. Spawned once the controller container exists and haulers run (see [Spawning](Spawning)) |
| defender | Never-ending `defend` task, set at spawn; recycled once its room is back in PEACE (see [Defense](Defense-and-survival#defenders)) |
| remote_miner | Never-ending `remote_mine` task in a remote room, set at spawn (see [Economy](Economy#remote-mining)) |
| remote_hauler | Gathers in its remote room (drops and tombstones, then abandoned storage, then ruins and other abandoned structures, mined energy in containers last) until full, or once the room has no energy left to take and it holds at least 25%, then spends at home through the hauler conditions (a partial load with nothing to fill goes back to top up) |
| reserver | Never-ending `reserve` task: 2 CLAIM on the remote controller (strips an Invader reservation first) |
| remote_defender | `remote_defend` task in a remote room: kills enemy creeps (healers first) and the invader core, then recycles at home after 50 clear ticks (see [Economy](Economy#remote-mining)) |
| scout | Spawned by hand only (1 MOVE). Walks to `Memory.scoutRoom` and stands near its center for vision; logs arrival and each hit taken as WARN |
| raider | Spawned from `Memory.raid` (see Memory-toggles): [ATTACK, MOVE] pairs. Gathers in the rally room, enters the target with the squad, attacks armed creeps, spawns and invader cores, towers, other creeps, extensions, the rest, then storage and terminal; skips anything under a rampart and all walls. Retreats while towers there have energy or a safe mode is on or still possible (`src/raid.ts`) |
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
| `emergency_deliver` (closest spawn or extension while spawns plus extensions hold under 300; tower below its minimum) | creep empty, target full, or the minimum is met: spawns plus extensions hold 300 (spawn, extension), tower holds 500 |
| `build` | creep empty or site finished. Works from a quiet tile in range 3 (see below) |
| `repair` | creep empty or target reached `until` (full for non-decaying structures). Works from a quiet tile in range 3 (see below) |
| `upgrade_controller` | creep empty and the controller link/container empty too (an empty upgrader refills there and stays). Only the first 2 upgraders by name keep refilling while construction sites wait; the rest stop topping up, run empty, end and get build tasks from the pool. Once the room has dedicated upgraders, workers never refill there, run empty and leave the stand tiles to them. Out of range, it walks to a free tile next to the controller container that is in range 3 |
| `infinite_mine` (miners) | never. Repairs its source container or link below 80% (within range 3) instead of harvesting that tick |
| `infinite_upgrade` (upgraders) | only when the controller is lost. Reserves a free stand tile `x`/`y` next to the controller container in range 3 of the controller, stays there, upgrades and withdraws from the adjacent container or link every tick it has room. Repairs that container or link below 80% (within range 3) instead of upgrading that tick |
| `recycle_self` (target: spawn) | never: the creep is recycled. Drops energy into a spawn or extension it passes |

## Pools and conditions

- The **pools** process (priority 28) runs every free worker through `WORKER_CONDITIONS` (`src/pools.ts`)
  in order. The first condition that passes and finds a target assigns the task. None pass: the creep is
  skipped, stays free and parks on the nearest parking spot within 8 tiles of the spawn (bubble 💤 idle): a bare tile (no
  structure or site), not next to a road or anything creeps work at (spawn, extensions, storage, towers, links, containers,
  terminal, labs, controller, sources, mineral), and not a choke (a tile whose passable neighbors only connect through it).
  Spots are cached in the heap per room until structures or sites change (`src/parking.ts`).
- Build and repair use the same quiet tiles: the creep stays on one within range 3 of its target, else walks to the
  nearest free one (working on the way when already in range), else walks into range as before. So it never parks on a
  road, a rampart, a choke or next to storage, spawn or extensions while it works.
- Every creep that waits uses the same rule (`park` or `standNear` in `src/parking.ts`): idle pooled creeps, remote
  creeps sent home from an unsafe remote, remote haulers with no safe remote, idle defenders (unless already on a
  rampart) park at home; a remote hauler with nothing to take waits on a quiet tile within 3 of its source; the scout
  stands on one within 5 of the room center; raiders wait on one within 3 of the rally center.
- A task that ends during the creeps process asks the pool for the next one at once, so no tick is lost.
- Conditions see the creep (position, cargo) and the room (`PoolCtx`): how many workers hold each task
  type.
- "Low" means carrying under 25% of capacity: a low creep runs the gather rules (a gather task then runs
  until full). If nothing is there to gather and it carries some energy, it falls through to the spend rules;
  only an empty creep with nothing to gather stays free.

| # | Condition | Task |
| --- | --- | --- |
| 0 | Empty, ticks to live under 75 (200 or 5% of 1500, whichever is lower) | recycle_self (even if another creep is already recycling) |
| 1 | Low, the closest dropped energy or tombstone worth the trip | pickup (drop) or take (tombstone) |
| 1b | Low, the closest ruin worth the trip, or unclaimed (abandoned hostile) structure with energy and no hostile rampart | take |
| 2 | Low, a non-exhausted, not statically mined source has fewer harvesters than free tiles + 1 | harvest |
| 4 | Low, otherwise | take from the closest storage or container with energy |
| 5 | Carrying, damaged tower or spawn | repair (to full) |
| 6 | Carrying, spawns plus extensions under 300 (target: closest spawn or extension), or a tower under 500 | emergency_deliver |
| 7 | Carrying, a dangerous hostile in the room and a tower not full | deliver (towers only, filled to the brim) |
| 8 | Carrying, an own rampart under 5k hits (or under the RCL target if lower; ramparts decay, walls do not) | repair (to the RCL target) |
| 8b | Carrying, a road or container below 25% (about to be lost) | repair (to full, or until the creep is empty) |
| 9 | Carrying, fewer than 2 creeps with an upgrade_controller task (current or planned next) | upgrade_controller |
| 10 | Carrying, a spawn or extension not full, or a tower below 80% | deliver (closest; towers filled to full) |
| 11 | Carrying, a construction site | build (most urgent type, then closest) |
| 12 | Carrying, a damaged non-decaying structure (walls excluded), else an own rampart, planned or kept wall below 75% of the RCL target | repair (to full; barriers to the target) |
| 13 | Carrying, a road or container below 60% | repair (to full, or until the creep is empty) |
| 14 | Carrying | upgrade_controller (also at RCL 8; workers never stockpile, or they would cycle with rule 4) |

Barrier targets are on [Defense and survival](Defense-and-survival#barriers). Leftover walls from earlier owners
are repaired only when they are part of the outer line.

Repair rules skip a structure only while another creep holds a `repair` task on it. Haulers delivering to a
container, or creeps taking from it, do not count (they once hid the controller container from repairers until it
decayed away).

There are no shares and no emergencies: workers take the first rule that applies.

## Lookahead (`nextTask`)

When a worker or hauler gets a task, its next one is planned at once and kept in `nextTask` (same shape).
Each task type says what comes after it: `then: "spend"` (harvest, pickup, take) or `then: "gather"` (deliver,
emergency_deliver, build, repair, upgrade_controller, stockpile). The pool's conditions are run as if the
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
  anywhere in the room; else the closest container or storage (never the controller container) holding a quarter of
  its capacity, net of haulers already heading there. Storage counts only while something needs energy (spawns or
  extensions not full, a tower below 80%, or the controller container with room below RCL 8). Free carrying haulers
  run `HAULER_CONDITIONS`: spawn below minimum, tower below minimum (500), spawn/extension/tower not full (towers at
  least 80%), the controller container (below RCL 8 only, and only while its
  energy is below its capacity minus the hauler's capacity, so a full load fits), then stockpile in storage. With nowhere to deposit, a
  hauler keeps its load and parks.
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
  stuck for 5 ticks. Normal paths ignore creeps (cost 0); a stuck repath counts only the creeps next to it as costly tiles (cost 15, about 5 to 10 ticks of walking), not walls: the creep takes a short
  detour around a jam or waits behind it, and a jam never makes the goal look unreachable. An incomplete search result
  (goal not reached) is walked for at most 5 ticks before searching again, so a creep never follows a partial path to a
  dead end. Set `Memory.visualizePaths = true` to draw paths
  (dashed white lines, costs CPU, off by default).
- A creep shows an emoji speech bubble only when its task changes: harvest/infinite_mine ⛏️, deliver 🚚, haul 📥,
  build 🔨, repair 🔧, upgrade_controller ⚡, emergency_deliver 🚨 ("🚨 urgent"), stockpile 📦, pickup 🫳, take 🔋, idle 💤, recycle_self ♻, shown as emoji plus word (for example "⛏ harvest"; long names are shortened: "⚡ upgrade", "⛏ mine", "♻ recycle"). Bubbles are private unless `Memory.publicSay = true`; `Memory.sayEveryTick = true` shows them every tick.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
