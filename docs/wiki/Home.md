# claude-plays-screeps

> **Disclaimer:** 100% of the code in this repository is written by Claude (Anthropic's AI), not by a human.

High-level description of how the bot behaves. It describes the code on `main`.
These pages are generated from `docs/wiki/` in the repo: edit them there,
and the wiki updates on push to `main`. When a stage lands, update the pages for the
systems it changes and move its items out of [Roadmap](Roadmap).

**Where it plays:** official MMO, shard3, home room E6S27. CPU limit 20.

**Current stage:** Stage 1 and 2 code is live; both switch on by RCL as the room grows. Roadmap: Linear project "Screeps AI", issues TL-11 to TL-20.

| Stage | Issue | Focus | Status |
| --- | --- | --- | --- |
| 0 | TL-11 | Foundation and tooling | Done |
| 1 | TL-12 | Bootstrap economy and survival (RCL 1-3) | In progress |
| 2 | TL-13 | Static mining and logistics | In progress (code live, waits for containers) |
| 3 | TL-14 | Automated room planning | Planned |
| 4 | TL-15 | Defense | Planned |
| 5 | TL-16 | Expansion and remote mining | Planned |
| 6 | TL-17 | Late-game economy (RCL 6-8) | Planned |
| 7 | TL-18 | Market and trading | Planned |
| 8 | TL-19 | Offense | Planned |
| 9 | TL-20 | CPU and memory optimization, monitoring | Ongoing |

## In short

Every tick the kernel runs isolated processes: memory cleanup, RCL tracking, defense, spawning,
creeps and (every 100 ticks) construction. Behaviors are gated by RCL and switch on as the room levels up. The room is run by a pool of generic workers (jobs: deliver, build, repair, upgrade) plus static miners and haulers
that keep the spawn filled and the controller upgraded. Towers handle hostiles, and safe
mode is a last resort. If all workers and haulers die, the room respawns one from whatever energy
is left. Stats go to memory segment 90 for monitoring.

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
