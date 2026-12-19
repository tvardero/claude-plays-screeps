## Main loop

`src/main.ts` exports `loop`, which hands the process list to the kernel (`src/core/kernel.ts`).
Each tick the kernel:

1. Sorts processes by priority (lower runs first).
2. Skips a process if the CPU bucket is below its `minBucket` (only `construction` has one).
3. Skips a process when the [CPU budget](#cpu-budget-and-shedding) is spent (status `throttled`).
4. Runs each process inside its own try/catch, so one failure never stops the tick.
   Errors are logged with a per-process failure counter (reset on global reset).
5. Records CPU used and status (`ok`, `error`, `skipped`, `throttled`) per process.
6. Writes stats to memory segment 90, the WARN/ERROR ring to 92 and the history pages to 60-67 and 70-89 ([Logging and stats](Logging-and-stats#history-segments-60-67-and-70-89)).

## CPU budget and shedding

`src/core/budget.ts`. Going past `Game.cpu.tickLimit` aborts the whole tick (no creep acts, Memory changes
are lost), and with an empty bucket the tick limit drops to the 20 CPU limit. So the bot sheds work by
priority instead:

- **Hard budget**: `tickLimit - 2`. Nothing starts past it; the 2 CPU reserve covers stats, the log flush
  and Memory serialization.
- **Soft budget**, by bucket: 7000+ the hard budget; 3000+ 1.5 x limit; 1000+ the limit; below 1000
  0.7 x limit, so the bucket refills.
- **Critical** work runs up to the hard budget, everything else stops at the soft budget. Critical processes:
  `memory`, `features`, `defense`, `nukeDetection`, `spawning`, `links`, `pools`, `creeps.defenders`, `creeps.workers`, `creeps.haulers`.
  `remoteRooms`, `creeps.offender`, `creeps.remoteDefense`, `creeps.remote`, `construction`, `market`, `pixels` and `history` are not.
- **Room importance**: owned rooms under attack first, then owned rooms with spawns, by RCL; unowned rooms
  last. Critical rooms are the most important owned room and every owned room under attack.
- `spawning` and `pools` walk rooms in that order and skip non-critical rooms past the soft budget.
  Each `creeps.*` process runs its role group's creeps by home-room importance, then role (miner, worker,
  upgrader); creeps of non-critical rooms stop at the soft budget, creeps of critical rooms at the hard one
  (non-critical groups stop at the soft budget everywhere). Skipped creeps just idle for that tick.
- Skipped rooms and creeps go to stats (`shed`), and a `cpu` WARN (at most every 100 ticks) lands in the
  log ring.

## Processes

Registered in `src/processes.ts`, in run order:

| Priority | Process | Does |
| --- | --- | --- |
| 0 | `memory` | Sets the memory version, deletes memory of dead creeps |
| 1 | `features` | Tracks room RCL and logs which [features](Construction) switch on |
| 10 | `defense` | Towers and safe mode |
| 11 | `nukeDetection` | Every 100 ticks, logs and records incoming nukes |
| 15 | `remoteRooms` | For each visible remote room in `Memory.remoteRooms`: records sources, controller, reservation, loot and hostiles in `Memory.remotes` (enemy force as danger, invader core, another owner; unsafe while danger beats the remote defenders there), and plans remote roads every 500 ticks; drops `Memory.remotes` entries no longer listed ([Economy](Economy#remote-mining)) |
| 20 | `spawning` | Keeps each room's creep population at target |
| 25 | `links` | Moves energy between links ([Economy](Economy)) |
| 28 | `pools` | Emergencies, then gives free workers and haulers a task ([Creep roles](Creep-roles#pools-and-conditions)) |
| 30 | `creeps.defenders` | Runs defenders |
| 31 | `creeps.workers` | Runs miners, workers and upgraders |
| 32 | `creeps.haulers` | Runs haulers |
| 33 | `creeps.offender` | Runs scouts and raiders (not critical) |
| 34 | `creeps.remoteDefense` | Runs remote defenders (not critical) |
| 35 | `creeps.remote` | Runs remote miners, remote haulers and reservers (not critical) |
| 40 | `construction` | Places construction sites ([Construction](Construction)); every 100 ticks (tick % 100 = 50) destroys leftover walls in no barrier line, unless hostiles are in the room. `minBucket` 1000 |
| 85 | `market` | Every 100 ticks (tick % 100 = 37), sells owned pixels by dealing against the best buy order, only at or above `average + stdDev / 2` of the pixel price history (last ~14 days, lowest, highest and noisiest day dropped, volume-weighted; cached in the heap 5000 ticks). Pixels no bid takes go on one standing sell order: 1% under the lowest other ask, capped at `average + 2 * stdDev`, never under that floor; repriced when the target moves over 2%, extended for new pixels, cancelled once filled. The 5% order fee is paid in credits (skipped if credits fall short). No terminal needed. Sales and order changes logged at INFO. `minBucket` 1000. Off with `Memory.disablePixelSales = true` |
| 90 | `pixels` | In peace time, turns a full CPU bucket (10000) into a pixel, only while average CPU used (about the last 50 ticks) is under half the limit. Peace: no hostiles or incoming nukes in owned rooms, controller above half its downgrade timer, and each room has a worker or hauler. Logged at INFO; owned pixels in stats (`pixels`). Off with `Memory.disablePixels = true` |
| 95 | `history` | Every 10 ticks, resolves placed construction sites as built or removed in the build history; every tick, logs level-ups and safe mode changes; every 100 ticks, samples controller progress and the CPU bucket ([Logging and stats](Logging-and-stats#history-segments-60-67-and-70-89)) |

Defense runs before spawning and creeps so it always gets CPU first.
To add a system, write a `run()` function and register it here with a priority.

## Memory

`src/core/memory.ts`. `Memory.version` (now 1) marks the memory layout; when it changes,
a migration runs once. Dead creeps' memory is cleaned every tick.
Large or frequently written data goes in raw memory segments, not `Memory`. Version 2 moved creep paths
out of Memory into the heap. Caching policy: trade memory for CPU (heap for hot data, segments for large
static data such as room plans in segment 91).
