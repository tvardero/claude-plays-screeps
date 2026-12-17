`src/roles/`. Three roles: generic **workers** (a pool, jobs assigned by demand), and the Stage 2
specialists **miner** and **hauler**. `working` turns on when the creep is full and off when it is empty.

| Role / job | Gathers | Works on (first that applies) |
| --- | --- | --- |
| worker: `deliver` | Harvests its source (while not statically mined), else stores | Fill spawn, extensions, towers; else build; else stock the controller container; else upgrade |
| worker: `build` | Dropped energy, containers/storage, then harvest | Highest-priority site, nearest first; else repair; else upgrade |
| worker: `repair` | Same as build | Repair roads/containers below 60%; else build; else upgrade |
| worker: `upgrade` | Controller link/container first, then as build | Upgrade controller |
| miner | Its source container (static) | See [Economy](Economy) |
| hauler | Its source container and spills | Spawn/extensions, towers, controller container, storage |

## Worker pool

`src/jobs.ts` (process `jobs`, before `creeps`).

- **Allocation:** without haulers, `deliver` comes first, capped by free tiles + 1 per unmined source
  (the source at 40,44 in E6S27 has 1 free tile: 1 harvesting worker and 1 spare). Then 1 worker always upgrades
  (once there are 2+ workers, or at once if the controller is below half its downgrade timer). The rest
  are split by the ratio of outstanding work: construction left, repair hits missing, refill need when
  haulers cover delivery, and upgrade as the sink.
- **Commitment:** a worker keeps its job for a whole trip. If the job runs out of targets mid-trip
  (for example every extension is full), it moves to the next fallback of the same job (deliver: build,
  stock the controller container, upgrade) and stays there for the rest of the trip, never flipping back.
  Delivery targets are sticky claims: a carrier keeps its extension until it is full, and its load
  counts against that extension for every other carrier.
- **Returning to the pool:** when the trip ends (the worker ran empty) it clears its job and is assigned on
  the next tick to the job with the largest deficit. Busy workers are never rebalanced.
- **Emergency preemption:** only if the spawn cannot afford a creep and nobody delivers (without haulers),
  or the controller is at risk with no upgrader, the fullest non-upgrading worker is pulled off its job.
- Work estimates are cached in the heap for 20 ticks. On a new job the worker shows the job bubble.
- Harvesting workers pick the source with the lowest load per (free tiles + 1). When every free tile is taken,
  the spare waits 2 tiles away (bubble ⏳ wait), off the access tiles, and steps in as soon as one opens.
  With static mining the replacement miner is pre-spawned instead (see [Economy](Economy)).

- Movement goes through `go()` (`src/core/move.ts`): PathFinder paths cached per creep in the global
  heap (not in Memory), one cost matrix per room cached for 500 ticks or until the structure count
  changes, `moveByPath` to follow. Repaths when the target changes, the creep leaves its path, or it is
  stuck for 2 ticks (then around creeps). Set `Memory.visualizePaths = true` to draw paths
  (dashed white lines, costs CPU, off by default).
- A creep shows an emoji speech bubble only when its task changes: harvest/mine ⛏️, deliver 🚚, haul 📥,
  build 🔨, repair 🔧, upgrade ⚡, stock 📦, pickup 🫳, take 🔋, idle 💤, wait ⏳, recycle ♻, shown as emoji plus word (for example "⛏ harvest"). Bubbles are private unless `Memory.publicSay = true`.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
