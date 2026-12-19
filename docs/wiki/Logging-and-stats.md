## Logging

`src/core/log.ts`. Console lines look like `[tick] LEVEL scope: message`, plain text.
`Memory.logLevel` sets the threshold: 0 debug, 1 info (default), 2 warn, 3 error.

Logged today: each spawn (info), spawn failures other than low energy (warn),
safe mode activations (warn), process and creep errors with stack (error), memory migrations (info).

## Stats

`src/core/stats.ts` writes JSON to memory segment **90** every tick:

- `current`: CPU used, limit and bucket; GCL and GPL; creep count; credits; memory size;
  per owned room RCL, controller progress, energy available and capacity, stored energy,
  creeps; per-process CPU and status; `history` (lines in the creep and build history, and the current cap); `shed` (rooms and creeps skipped this tick for lack of CPU, see [Main loop](Main-loop#cpu-budget-and-shedding)).
- `history`: the last 100 samples, one every 10 ticks (about 1000 ticks). Each sample's `processes` holds CPU per process averaged over its 10-tick window, plus `total` (average CPU used); processes that averaged 0 CPU are left out to keep the segment under 100 KB.

History lives in the global heap, so it starts over after a global reset.
Read it with screeps-mcp memory segment tools, or in the console after
`RawMemory.setActiveSegments([90])`: `JSON.parse(RawMemory.segments[90])`.

## Warning log (segment 92)

WARN and ERROR lines are also kept in a ring buffer of the last 100 entries (messages cut to 500 characters),
written to raw memory segment 92 at the end of any tick that adds one:
`{ entries: [{ t: tick, l: "WARN" | "ERROR", s: scope, m: message }] }`. It survives global resets (the old
entries are merged back once the segment is readable). The emergency check reads it to see warnings between runs.

## History (segments 60-67 and 70-89)

`src/core/history.ts`, `src/history.ts`. Three append-only logs of plain text lines, meant for the evolution run:

- **Creep history** (segments 70-81): one line per finished creep task.
  `end|creep|role|task|target|why|how|from>to|dist|start|ticks|cpu`
  - `target`: `source@24,31`, `extension@20,30`, `drop@E6S28:3,4` (room only when not the creep's room), or `#` plus the id's tail when the target is gone.
  - `why`: the task's reason (pool condition name, `spawn`, `outdated`, ...). `how`: `done` (ended by its own logic), `replaced` (another task took over), or how the creep died:
    `oldagedeath` (ticks to live ran out, also on the way to recycling), `recycled` (on its `recycle_self` task, unhurt), `killed` (hurt or hostiles in its room
    at the last look), `unknowndeath` (no look since a global reset, or suicide). A creep that dies with no task logs task `idle`.
    A `killed` death also logs a WARN line (scope `death`: name, role, home, last position, task, hurt, hostile owners in
    its room), so it lands in the segment 92 ring; an `unknowndeath` logs the same as INFO.
  - `from>to`: `room:x,y` where the task started and ended (`?` when the start was lost to a global reset). `dist`: tiles moved during the task.
  - `start`, `end`, `ticks`: game ticks. `cpu`: CPU the creep used while on the task.
- **Build history** (segments 82-89): `tick|room|kind|what|why|start|done|ticks|result`
  - `plan` lines: a planning step ran (`layout`, `defense`, `roads`, `links`); start and done are the same tick, `result` is `cpu N`.
  - `site` lines: a construction site placed at `start` (`why` is the step: `extensions rcl3`, `roads`, `outer line`, ...)
    resolved at `done` as `built` or `removed`. Open sites wait in `Memory.history.sites` (checked every 10 ticks).
- **Colony history** (segments 60-67): `tick|room|kind|detail`
  - `ctrl` (every 100 ticks per owned room): `rcl=3 progress=5000/135000 pct=3.7 rate=10.0/t downgrade=20000`; `rate` is
    progress per tick since the last sample (`?` after a reset or level-up).
  - `rcl`: level change, `2>3`.
  - `safemode`: `activate result=0 why=...` (the bot tried), `on ticks=N`, `off`, `available 3>2`, `cooldown ticks=N`, `cooldown over`.
  - `cpu` (room `-`, every 100 ticks): `bucket=9876/10000 delta=+120 avg=12.3 max=18.2 limit=20`; avg and max are CPU used per tick over the window.
  - Changes are seen against the last look in the heap, so a change across a global reset is not logged.

Storage: each log is a ring of pages, one page per segment, text `#creep <seq>` then one line per entry. Only the
newest page lives in the heap; it is written every 5 ticks (up to 5 ticks of lines can be lost to a global reset).
`Memory.history.creep` / `.build` / `.colony` hold the index: `{ cap, seq, pages: [[segment, seq, lines], ...] }`, oldest first.
Read the pages in that order. Lines live in segments, not `Memory`, because Memory is parsed every tick: 1 MB of
history there would cost several CPU per tick.

Cap: at most 10000 lines per log, kept by dropping whole oldest pages (a page holds cap/5 lines, at least 40).
Every 100 ticks the cap follows memory pressure (Memory size against its 2 MB limit, or heap use against the heap
limit, whichever is higher): above 80% it shrinks by a fifth, down to 200; below 60% it grows back by a tenth.

Read from outside: `GET /api/user/memory?path=history&shard=shard3` for the index, then
`GET /api/user/memory-segment?segment=<id>&shard=shard3` per page.
