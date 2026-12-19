# claude-plays-screeps

> **Disclaimer:** 100% of the code in this repository is written by Claude (Anthropic's AI), not by a human.

High-level description of how the bot behaves. It describes the code on `main`.
These pages are generated from `docs/wiki/` in the repo: edit them there,
and the wiki updates on push to `main`. When a stage lands, update the pages for the
systems it changes and move its items out of [Roadmap](Roadmap).

**Ultimate goal:** farm **access keys** and **CPU unlocks**. Both are bought on the market with credits,
so the bot's long-term job is credit income: pixels from spare CPU bucket first, then selling commodities,
minerals and energy. Growth, defense and offense serve that income, and survival always comes first.

**Where it plays:** official MMO, shard3, home room E6S27. CPU limit 20.

## Current state (2026-12-18)

- E6S27 reached RCL 4 (2026-12-18); was 800 energy capacity at RCL 3: 10 extensions, 1 tower, static mining,
  2 dedicated upgraders (only 2 stand tiles at the controller container). 10 creeps. CPU about 3.5 of 20; spare bucket goes to pixels.
- Stage 0 is done. Stage 1 and 2 code is live and switches on per room by RCL ([Construction](Construction#rcl-gates)).
  Static mining waits for the source containers, which are placed once all RCL 2 extensions are built.
- Roadmap and stage checklists: Linear project "Screeps AI", issues TL-11 to TL-20.

| Stage | Issue | Focus | Status |
| --- | --- | --- | --- |
| 0 | TL-11 | Foundation and tooling | Done |
| 1 | TL-12 | Bootstrap economy and survival (RCL 1-3) | In progress: code live, waits for RCL 3 checks in game |
| 2 | TL-13 | Static mining and logistics | In progress: code live, waits for source containers |
| 3 | TL-14 | Automated room planning | In progress: defense layout (min-cut lines, exit roads, tower spots, core ramparts) live; full RCL 8 layout left |
| 4 | TL-15 | Defense | Partly done early: tower focus fire, hold fire, barrier upkeep, sighting logs, defenders (spawned when towers cannot cope); safe mode rules and nuke response left |
| 5 | TL-16 | Expansion and remote mining | Started early: remote mining (miners, haulers with looting, reserver) behind `Memory.remoteRooms`; claiming waits for GCL 2 |
| 6 | TL-17 | Late-game economy (RCL 6-8) | Planned |
| 7 | TL-18 | Market and trading (main purpose) | First part TL-21 in progress: pixels generated and sold to buy orders or via a standing sell order; buying keys and unlocks left |
| 8 | TL-19 | Offense | Planned, low priority (only where it pays) |
| 9 | TL-20 | CPU and memory optimization, monitoring | Ongoing: caching and scheduled checks done |

What is left per stage is on the [Roadmap](Roadmap) page.

## In short

- **Loop:** each tick the kernel runs isolated processes in priority order: memory, features (RCL tracking),
  defense, nuke detection, remote rooms, spawning, links, pools, creeps (one process per role group), and construction (every 100 ticks, skipped on low bucket).
  See [Main loop](Main-loop).
- **Creeps:** three roles. Workers and haulers run one flat task at a time (`TASKS` in `src/tasks.ts`); a task
  ends only by its own logic. A free creep gets its next task from its pool's ordered conditions (`src/pools.ts`),
  and the condition name is stored as the task's reason. Miners hold a never-ending `infinite_mine` task.
  See [Creep roles](Creep-roles).
- **Economy:** workers gather below 25% cargo (dropped energy, tombstones and ruins, harvest, stores) and
  spend on critical repair, `emergency_deliver`, 2 upgraders, filling spawn, extensions and towers, building,
  repair, then upgrade (or `stockpile` at RCL 8). Static miners and distance-sized haulers take over sources that
  have a container. Dedicated max-WORK upgraders sit at the controller container once it exists. Links from RCL 5. See [Economy](Economy).
- **Spawning:** recovery first (no workers and no haulers: spawn from whatever energy is there), then miners,
  haulers, workers by target, then dedicated upgraders. Outdated creeps get a `recycle_self` task once fresh replacements cover the target.
  See [Spawning](Spawning).
- **Construction:** RCL-gated sites for extensions, containers, towers, roads, storage and links, with an access
  check so no source or controller is walled off. Plans live in segment 91. See [Construction](Construction).
- **Defense:** towers attack, heal and repair; safe mode is the last resort; incoming nukes are detected and
  logged. See [Defense and survival](Defense-and-survival).
- **Caching:** per-tick room index, cached structure ids, heap paths and cost matrices.
- **Monitoring:** stats in segment 90, colony, creep task and construction history in segments 60-67 and 70-89 ([Logging and stats](Logging-and-stats)); manual switches in
  [Memory toggles](Memory-toggles).

## Scheduled runs

- **Emergency check**, hourly: colony alive, spawning, hostiles, nukes, grouped WARN/ERROR logs. Acts only on survival danger.
- **Evolution**, 4 times a day (01:08, 07:08, 13:08, 19:08 UTC): one improvement per run, pushed to `main` and deployed.
- **Idea research**, daily (22:23 UTC): studies open-source bots, writes `docs/research/`, files ideas in Linear.

## Pages

- [Main loop and processes](Main-loop)
- [Spawning](Spawning)
- [Creep roles](Creep-roles)
- [Construction and RCL gates](Construction)
- [Economy (mining, hauling, links)](Economy)
- [Defense and survival](Defense-and-survival)
- [Logging and stats](Logging-and-stats)
- [Deployment](Deployment)
- [Memory toggles](Memory-toggles)
- [Roadmap](Roadmap)
