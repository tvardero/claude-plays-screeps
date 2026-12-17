`src/roles/`, `src/tasks.ts`, `src/jobs.ts`. Three roles: generic **workers** (a pool, dispatched by rules),
and the Stage 2 specialists **miner** and **hauler**.

| Role | Does |
| --- | --- |
| worker | Runs one task object at a time (below); free workers are dispatched by the rule list |
| miner | Sits on its source container and harvests (see [Economy](Economy)) |
| hauler | Its source container and spills to spawn/extensions, towers, controller container, storage |

## Task objects

A creep's task is an object in memory: `{ type, id, since, state? }`. `type` picks the handler in `TASKS`
(`src/tasks.ts`), `id` is the target, `since` the start tick. `state` holds only type-specific parameters
(`TaskStates`) and is omitted when empty: `wait.range`, `deliver.amount`, `repair.until` (hits to reach).
Each handler defines `validate(creep, target, state)` (target exists and still makes sense), `isDone` and `run`.

| Task | Done when | Invalid when |
| --- | --- | --- |
| `harvest` | creep full | source empty |
| `wait` (near a busy source) | a tile next to the source frees up | source gone |
| `pickup`, `take` | creep full | pile gone / store empty |
| `deliver` | creep empty | target full (after other carriers' claims) |
| `build` | creep empty | site gone (built) |
| `repair` | creep empty | target reached `state.until` (90% when picked) |
| `stock` (controller container) | creep empty | container full |
| `upgrade` | creep empty | controller lost |

## Worker pool

- A worker **commits** to its task. It returns to the **free pool** only when the task is complete or
  interrupted (invalid target, or emergency preemption). There is no other way back, and busy workers are
  never rebalanced.
- A free worker is dispatched at once (same tick) by running `RULES` in `src/jobs.ts` in order. The first rule
  whose condition passes, and whose job has a task available, assigns that task (and job). If none pass,
  the worker idles 4 tiles from the spawn (bubble 💤 idle).
- Each job gives a gather task while the creep is empty (deliver: harvest its source while not statically
  mined, else stores; upgrade: controller link/container first; build/repair: dropped energy, stores, then
  harvest) and a work task while it carries energy (deliver: fill spawn/extensions/towers, else stock the
  controller container; build; repair; upgrade).

| # | Rule | Job |
| --- | --- | --- |
| 1 | Nobody delivers, haulers do not cover the sources, and the spawn cannot afford a creep | deliver |
| 2 | Controller below half its downgrade timer and nobody upgrades | upgrade |
| 3 | No creep upgrades (2+ workers) | upgrade |
| 4 | Deliverers below their share | deliver |
| 5 | Builders below their share | build |
| 6 | Repairers below their share | repair |
| 7 | Carrying energy and something needs filling (spend only) | deliver |
| 8 | Carrying energy and a site exists (spend only) | build |
| 9 | Upgraders below their share | upgrade |
| 10 | Otherwise | upgrade |

- **Shares** come from `allocate`: without haulers, harvest/deliver first, capped by free tiles + 1 per
  unmined source; 1 upgrader; the rest split by outstanding work (construction left, repair hits, refill need
  when haulers cover delivery, upgrade as the sink).
- **Emergency preemption** (process `jobs`): when rule 1 or 2 applies and there is no free worker, the fullest
  non-upgrading worker is interrupted and forced onto that job.
- Delivery targets are sticky claims: a carrier keeps its extension until it is full, and its load counts
  against it for every other carrier.
- To add behavior, add a rule to `RULES` (and a task type to `TASKS` if needed).
- Work estimates are cached in the heap for 20 ticks. Every new task shows its bubble.
- Harvesting workers pick the source with the lowest load per (free tiles + 1). When every free tile is taken,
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
