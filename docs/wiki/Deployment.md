- `npm run check` (typecheck, lint, tests, build) runs in CI on every push and PR.
- `npm run build` bundles `src/` into `dist/main.js`.
- `npm run deploy` uploads it with `SCREEPS_TOKEN`, `SCREEPS_SERVER`, `SCREEPS_BRANCH`;
  screeps-mcp `upload_code` does the same. The live code is on branch `default`.
- The token is never committed.
