## Main loop

`src/main.ts` exports `loop`, which hands the process list to the kernel (`src/core/kernel.ts`).
Each tick the kernel:

1. Sorts processes by priority (lower runs first).
2. Skips a process if the CPU bucket is below its `minBucket` (only `construction` has one).
3. Runs each process inside its own try/catch, so one failure never stops the tick.
   Errors are logged with a per-process failure counter (reset on global reset).
4. Records CPU used and status (`ok`, `error`, `skipped`) per process.
5. Writes stats to memory segment 90.

## Processes

Registered in `src/processes.ts`, in run order:

| Priority | Process | Does |
| --- | --- | --- |
| 0 | `memory` | Sets the memory version, deletes memory of dead creeps |
| 1 | `features` | Tracks room RCL and logs which [features](Construction) switch on |
| 10 | `defense` | Towers and safe mode |
| 11 | `nukes` | Every 100 ticks, logs and records incoming nukes |
| 20 | `spawning` | Keeps each room's creep population at target |
| 25 | `links` | Moves energy between links ([Economy](Economy)) |
| 28 | `pools` | Emergencies, then gives free workers and haulers a task ([Creep roles](Creep-roles#pools-and-conditions)) |
| 30 | `creeps` | Runs each creep's task |
| 40 | `construction` | Places construction sites ([Construction](Construction)), `minBucket` 1000 |
| 90 | `pixels` | In peace time, turns a full CPU bucket (10000) into a pixel, only while average CPU used (about the last 50 ticks) is under half the limit. Peace: no hostiles or incoming nukes in owned rooms, controller above half its downgrade timer, and each room has a worker or hauler. Logged at INFO; owned pixels in stats (`pixels`). Off with `Memory.disablePixels = true` |

Defense runs before spawning and creeps so it always gets CPU first.
To add a system, write a `run()` function and register it here with a priority.

## Memory

`src/core/memory.ts`. `Memory.version` (now 1) marks the memory layout; when it changes,
a migration runs once. Dead creeps' memory is cleaned every tick.
Large or frequently written data goes in raw memory segments, not `Memory`. Version 2 moved creep paths
out of Memory into the heap. Caching policy: trade memory for CPU (heap for hot data, segments for large
static data such as room plans in segment 91).
