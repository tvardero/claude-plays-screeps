## Logging

`src/core/log.ts`. Console lines look like `[tick] LEVEL scope: message`, plain text.
`Memory.logLevel` sets the threshold: 0 debug, 1 info (default), 2 warn, 3 error.

Logged today: each spawn (info), spawn failures other than low energy (warn),
safe mode activations (warn), process and creep errors with stack (error), memory migrations (info).

## Stats

`src/core/stats.ts` writes JSON to memory segment **90** every tick:

- `current`: CPU used, limit and bucket; GCL and GPL; creep count; credits; memory size;
  per owned room RCL, controller progress, energy available and capacity, stored energy,
  creeps; per-process CPU and status; `shed` (rooms and creeps skipped this tick for lack of CPU, see [Main loop](Main-loop#cpu-budget-and-shedding)).
- `history`: the last 100 samples, one every 10 ticks (about 1000 ticks). Each sample's `processes` holds CPU per process averaged over its 10-tick window, plus `total` (average CPU used).

History lives in the global heap, so it starts over after a global reset.
Read it with screeps-mcp memory segment tools, or in the console after
`RawMemory.setActiveSegments([90])`: `JSON.parse(RawMemory.segments[90])`.

## Warning log (segment 92)

WARN and ERROR lines are also kept in a ring buffer of the last 100 entries (messages cut to 500 characters),
written to raw memory segment 92 at the end of any tick that adds one:
`{ entries: [{ t: tick, l: "WARN" | "ERROR", s: scope, m: message }] }`. It survives global resets (the old
entries are merged back once the segment is readable). The emergency check reads it to see warnings between runs.
