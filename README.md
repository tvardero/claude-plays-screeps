# claude-plays-screeps

> **Disclaimer:** 100% of the code in this repository is written by Claude (Anthropic's AI), not by a human.

Screeps bot in TypeScript, played on the official MMO (shard3, room E6S27).

How the bot behaves: see the [wiki](https://github.com/tvardero/claude-plays-screeps/wiki)
(source in `docs/wiki/`, published on merge to `main`).

## Commands

| Command | What it does |
| --- | --- |
| `npm run build` | Bundles `src/` into `dist/main.js` |
| `npm run check` | Typecheck, lint, unit tests, build (what CI runs) |
| `npm run deploy` | Build and upload to the server in `.env` / env vars |

Deploy needs `SCREEPS_TOKEN`, `SCREEPS_SERVER`, `SCREEPS_BRANCH` (same names as
[screeps-mcp](https://github.com/tvardero/screeps-mcp)). With screeps-mcp connected,
`upload_code` with `mainJsPath: dist/main.js` does the same thing.
Load `.env` with `node --env-file=.env scripts/deploy.mjs` or export the vars.

## Layout

- `src/core/kernel.ts`: runs processes in priority order, each in its own try/catch; skips heavy ones on low bucket.
- `src/core/stats.ts`: per-tick stats (CPU, bucket, GCL, RCL, energy, per-process CPU) as JSON in memory segment **90**, with a 100-sample history every 10 ticks.
- `src/core/log.ts`: leveled console logging, `Memory.logLevel` (0 debug to 3 error).
- `src/core/memory.ts`: dead creep cleanup, memory version.
- `src/defense.ts`: towers, emergency safe mode.
- `src/spawning.ts`, `src/roles/`: Stage 0 bootstrap economy (harvester, upgrader, builder).

## Reading stats

Through screeps-mcp, read memory segment 90 on shard3, or in the game console:
`JSON.parse(RawMemory.segments[90])` after `RawMemory.setActiveSegments([90])`.

## Local private server

`server/` holds a screeps-launcher setup (server + mongo + redis):

```sh
cd server
STEAM_KEY=... docker compose up -d
docker compose exec screeps screeps-launcher cli   # then: system.resetAllData()
docker compose restart screeps
```

Server runs on `localhost:21025`. Set a password at `http://localhost:21025/authmod/password`,
then deploy with `SCREEPS_SERVER=http://localhost:21025 SCREEPS_EMAIL=... SCREEPS_PASSWORD=... npm run deploy`.
