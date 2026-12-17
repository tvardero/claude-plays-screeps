`src/roles/`, `src/tasks.ts`, `src/jobs.ts`. Three roles: generic **workers**, and the Stage 2
specialists **miner** and **hauler**. Every creep acts only on its task.

Creep memory is just `{ role, homeRoom, task?, recycle? }`.

| Role | Does |
| --- | --- |
| worker | Runs one task at a time; free workers are dispatched by the worker rules |
| miner | Gets a never-ending `mine` task at spawn (source in the task, see [Economy](Economy)) |
| hauler | Own pool: free empty haulers are sent to pickups, free carrying haulers spend by the hauler rules |

## Task objects

A creep's task is an object in memory: `{ type, id, since, state? }`. `type` picks the handler in `TASKS`
(`src/tasks.ts`), `id` is the target, `since` the start tick. `state` holds only type-specific parameters
(`TaskStates`) and is omitted when empty: `wait.range`, `deliver.amount`, `repair.until` (hits to reach).
Each handler defines `validate(creep, target, state)` (target exists and still makes sense), `isDone` and `run`.

| Task | Done when | Invalid when |
| --- | --- | --- |
| `harvest` | creep full (never after a partial harvest) | source empty or gone |
| `wait` (near a busy source) | a tile next to the source frees up | source gone |
| `pickup`, `take` | creep full | pile gone / store empty |
| `deliver` | creep empty | target full (after other carriers' claims) |
| `build` | creep empty | site gone (built) |
| `repair` | creep empty | target reached `state.until` (90% when picked) |
| `stock` (controller container or storage) | creep empty | no room left |
| `upgrade` | creep empty | controller lost |
| `mine` (miners) | never | source gone |

## Free pools and rules

- A creep **commits** to its task. It returns to its **free pool** only when the task is complete or
  interrupted (invalid target, or emergency preemption). There is no other way back; busy creeps are never
  rebalanced. A trip is two tasks: gather until full, then spend until empty.
- A free worker runs `RULES` (`src/jobs.ts`) in order, at once in the same tick. The first rule whose condition
  passes and that finds a task assigns that single task. If none pass, the worker idles 4 tiles from the
  spawn (bubble 💤 idle).
- Rules look at what the worker carries: **full** workers spend, **empty or partly full** workers gather (top
  up first). Only the emergency rules spend a partial load.
- **Shares** are counted by the task types creeps hold right now: harvest, wait, deliver and stock count as
  deliver; build, repair and upgrade count as themselves; gathering from stores counts as none.

| # | Rule (condition) | Task |
| --- | --- | --- |
| 1 | Carrying, spawn cannot afford a creep, nobody delivers | deliver |
| 2 | Carrying, controller below half its downgrade timer, nobody upgrades | upgrade |
| 3 | Full, 2+ workers and no creep upgrades | upgrade |
| 4 | Full, a spawn/extension/tower needs energy | deliver |
| 5 | Full, builders below share | build |
| 6 | Full, repairers below share | repair |
| 7 | Full, upgraders at share, controller container has room | stock |
| 8 | Full | upgrade |
| 9 | Not full, haulers do not cover, harvesters below share | harvest (or wait) |
| 10 | Not full, no creep upgrades | gather near the controller (link/container first) |
| 11 | Not full | gather: dropped energy, containers/storage, then harvest |
| 12-14 | Partly full and nothing to gather | deliver, build, upgrade |

- **Shares** come from `allocate`: without haulers, harvest/deliver first, capped by free tiles + 1 per
  unmined source; 1 upgrader; the rest split by outstanding work (construction left, repair hits, refill need
  when haulers cover delivery, upgrade as the sink).
- **Hauler pool** (process `jobs`): pickups (spills near sources, source containers with 100+) are sorted by
  amount; each goes to the closest free empty hauler while energy is left after what busy haulers will take.
  Free carrying haulers follow `HAULER_RULES`: deliver, stock the controller container, store in storage.
- **Emergency preemption** (process `jobs`): when rule 1 or 2 applies and there is no free worker, the fullest
  non-upgrading worker is interrupted and forced onto that task.
- Delivery targets are sticky claims: a carrier keeps its extension until it is full, and its load counts
  against it for every other carrier.
- To add behavior, add a rule to `RULES` (and a task type to `TASKS` if needed).
- Work estimates are cached in the heap for 20 ticks. Every new task shows its bubble.
- Harvesting workers pick the source (not statically mined) with the lowest load per (free tiles + 1), counted
  from current harvest/wait tasks. When every free tile is taken,
  the spare waits 2 tiles away (bubble ⏳ wait), off the access tiles, and steps in as soon as one opens.
  With static mining the replacement miner is pre-spawned instead (see [Economy](Economy)).

- Movement goes through `go()` (`src/core/move.ts`): PathFinder paths cached per creep in the global
  heap (not in Memory), one cost matrix per room (structures plus our own obstacle construction sites, which block our
  creeps) cached for 500 ticks or until the structure or site count changes, `moveByPath` to follow. Repaths when the target changes, the creep leaves its path, or it is
  stuck for 2 ticks (then around creeps). Set `Memory.visualizePaths = true` to draw paths
  (dashed white lines, costs CPU, off by default).
- A creep shows an emoji speech bubble only when its task changes: harvest/mine ⛏️, deliver 🚚, haul 📥,
  build 🔨, repair 🔧, upgrade ⚡, stock 📦, pickup 🫳, take 🔋, idle 💤, wait ⏳, recycle ♻, shown as emoji plus word (for example "⛏ harvest"). Bubbles are private unless `Memory.publicSay = true`.
- Each creep runs in its own try/catch, so one bad creep does not stop the others.
- Creeps with an unknown role are ignored.
