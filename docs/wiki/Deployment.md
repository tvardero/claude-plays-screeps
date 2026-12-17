- `npm run check` (typecheck, lint, tests, build) runs in CI on every push and PR.
- `npm run build` bundles `src/` into `dist/main.js`.
- `npm run deploy` uploads it with `SCREEPS_TOKEN`, `SCREEPS_SERVER`, `SCREEPS_BRANCH`;
  screeps-mcp `upload_code` does the same. The live code is on branch `default`.
  It refuses while the CPU bucket (segment 90) is below 3000 (`DEPLOY_MIN_BUCKET`), since every deploy is a global
  reset that recompiles and rebuilds the heap caches; `npm run deploy -- --force` skips the check for survival hotfixes.
- `npm run status` prints a one-shot snapshot in about 6 API calls: first line `OK:`, `WARN:` or `URGENT:` with tick,
  RCL, creeps, bucket and CPU, then urgent reasons, per-room state (spawns, downgrade, safe mode, hostiles, nukes) and
  the WARN/ERROR lines of segment 92 from the last ~1300 ticks, grouped. Exit code 0/1/2 (3 on API failure).
  `--since <tick>` sets the log window; `--history` adds colony history, a creep task summary and recent build
  history (used by the evolution run). The scheduled emergency check is this command.
- The token is never committed.
