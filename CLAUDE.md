# Notes for Claude

Screeps bot in TypeScript.

**Ultimate goal: farm access keys (`accessKey`) and CPU unlocks (`cpuUnlock`).** Both are account
resources bought on the market with credits, so judge every change by what it adds to credit income:
pixels from spare bucket first (TL-21, needs no terminal), then selling commodities, minerals and energy.
Keep bought keys and unlocks; never call `Game.cpu.unlock()` unless the person asks. Expansion, economy,
defense and offense serve that income. The colony must always survive, and survival beats income.

## Game

- Official MMO, **shard3**, home room **E6S27**. 20 CPU, no subscription.
- Live code is on branch `default` (active world).
- ToS: one account only, no bug exploits, no API or server abuse (keep request rates low).

## Workflow

- No PRs. Commit and push straight to `main`; the person gave full control of the repo.
- Run `npm run check` before pushing; CI runs the same on every push.
- Deploy after a behavior change and check it in game (console, stats segment).
- Reply to the person tersely about code, no breakdowns unless asked.

## Commands

| Command | Does |
| --- | --- |
| `npm run check` | Typecheck, lint, vitest, build |
| `npm test` | Unit tests only (`test/`, Screeps globals mocked in `test/setup.ts`) |
| `npm run build` | Bundle `src/` to `dist/main.js` |
| `npm run deploy` | Build and upload via the Screeps API (refuses at bucket < 3000; `-- --force` for hotfixes) |
| `npm run status` | Live snapshot: OK/WARN/URGENT verdict, rooms, grouped WARN/ERROR log; `-- --history` adds history summaries |

## Deploy and game access

- `SCREEPS_TOKEN`, `SCREEPS_SERVER`, `SCREEPS_BRANCH`, `SCREEPS_SHARD` come from the environment.
  **Never commit the token** or write it to Linear, memory or logs. `.env` is gitignored.
- screeps-mcp (github.com/tvardero/screeps-mcp) does the same with `upload_code`, plus console,
  memory, segments and room tools. It has no market tools.
- The cloud environment must allow `screeps.com`.

## Roadmap

- Linear project "Screeps AI" in team TL. TL-11 to TL-20 are stages 0 to 9.
- Advance one stage at a time; finish a stage's exit criteria before starting the next.
  Exception: TL-21 (pixels, selling them, buying keys and unlocks) runs alongside the current stage.
- Priority order: survival, credit income (TL-21, TL-18 market, TL-17 commodities), growth. Offense (TL-19) only where it pays.
- Schedules: an hourly emergency check (`npm run status`; acts only on URGENT), and an evolution run 4 times a day
  (`npm run status -- --history`, one improvement, at most one deploy per run). Keep scheduled runs cheap: start from
  `npm run status`, not ad-hoc API probing.

## Docs

- `docs/notes/game-mechanics.md`: game mechanics, constants, pitfalls and per-stage hints distilled from
  docs.screeps.com. Read it before designing or changing a system; add to it when you learn something new.
- `docs/wiki/` is the GitHub wiki source; `.github/workflows/wiki.yml` mirrors it on push to `main`.
  Update the pages for any system whose behavior changes, and the stage table in `Home.md`.
- Every manual `Memory` toggle the bot reads must be listed in `docs/wiki/Memory-toggles.md`
  (type, default, effect, console example). Update it when you add, rename or remove one.
- README holds setup and commands only.

## Code conventions

- `src/processes.ts` registers processes; the kernel (`src/core/kernel.ts`) runs each in its own
  try/catch, by priority. New systems are new processes, not code in `main.ts`.
- CPU shedding (`src/core/budget.ts`): mark survival processes `critical: true`; per-room loops walk
  `roomsByImportance()` and check `mayRun(isCriticalRoom(name))` so a CPU crunch skips minor rooms, not the tick.
- Roles in `src/roles/`, each creep isolated in try/catch. Creep memory is only `{ role, homeRoom, currentTask?, nextTask? }`
  (recycling is the `recycle_self` task): behavior is driven by the flat task object `{ type, target, since, ...fields }` (`src/tasks.ts`),
  which ends by its own logic; `nextTask` is the lookahead (see the Creep-roles wiki); free creeps (no task) get one from their pool's ordered conditions (`src/pools.ts`). Do not add per-creep state outside the task.
- Trade memory for CPU (person's standing preference): cache aggressively. Hot data in the global heap
  (`src/core/cache.ts`: per-tick room index, cached structure ids; `src/core/move.ts`: paths and cost
  matrices), large static data in raw segments (colony history pages: 60-67, creep and build history pages: 70-89, stats: 90, room plans: 91, WARN/ERROR log ring: 92; readers request them via
  `src/core/segments.ts`), and `Memory` only for small
  persistent state, since Memory is parsed every tick at a cost that grows with its size. Everything in the
  heap must rebuild lazily after a global reset. Measure CPU per process (stats history) before and after
  a caching change; drop caches that do not pay off.
- Bump `MEMORY_VERSION` in `src/core/memory.ts` with a migration when the Memory layout changes.
- Log via `log` from `src/core/log.ts`, never bare `console.log`. WARN and ERROR lines also go to a ring buffer
  (last 100) in raw segment **92**: `{ entries: [{ t: tick, l: "WARN"|"ERROR", s: scope, m: message }] }`. The
  hourly emergency check reads it (`/api/user/memory-segment?segment=92&shard=shard3`) to see warnings between runs.
- Defense layout (min-cut barrier lines, exit roads, tower spots) is planned once into the room plan (segment 91) by
  `src/construction/defense.ts`; tower math is pure in `src/threat.ts`. Leftover walls from earlier owners that face the
  outside are part of the outer line and repaired like planned walls, those bounding inner lines too (person, 2026-12-17);
  cheap leftover walls in no line are removed with `destroy()` for pathing. Barriers start at RCL 2, placed only once exit roads are built. Barriers are own ramparts plus planned and kept walls (`src/barriers.ts`).
- Pure logic (targets, body building) stays testable without game objects; add vitest tests for it.
- Strict TypeScript, typed-screeps globals, ES2018 target.
