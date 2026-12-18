What is done and what is left per stage. Stage details and checklists are in Linear (TL-11 to TL-21).

The ultimate goal is farming access keys and CPU unlocks with credits. Priority order: survival, credit
income, growth. Stages still advance one at a time, except **TL-21** (below), which runs alongside them.

- **TL-21 (part of Stage 7): in progress.** Done: pixels from a full bucket in peace time (`pixels` process), and
  selling them by dealing against buy orders at or above the history average plus half a stddev (`market`
  process), plus one standing sell order for pixels no bid takes. Left: buy `cpuUnlock` and `accessKey` with the
  credits (instant buy under the average, credit reserve). Unlocks trade around 140-200M credits on shard3, so
  this waits until credits get near that.

- **Stage 0 (TL-11): done.** TypeScript build, lint, tests, CI, `npm run deploy`, kernel with per-process
  isolation, logging, stats in segment 90. A local private server config is in `server/` but has not been used yet.
- **Stage 1 (TL-12): in progress, code live.** Done: priority spawning with recovery from any energy,
  energy-scaled bodies and targets, RCL gates, automatic sites for extensions, containers, towers and roads,
  build priority, safe mode as last resort, recycling of outdated creeps.
  Left: reach RCL 3 with no manual help and check the first tower in game; a recovery test after losing all creeps;
  rampart on the spawn.
- **Stage 2 (TL-13): in progress, code live.** Done: static miners on source containers, haulers sized by
  distance in a room pool, claim-based delivery to spawn, extensions, towers and the controller container,
  storage and `stockpile`, road and container repair, links (RCL 5), traffic repathing.
  Left: confirm in game once source containers are built (both sources mined near full rate, spawning limited
  by capacity, not delivery); tune hauler counts; roads on hot paths from traffic data.
- **Stage 3 (TL-14): in progress, code live.** Done: defense layout (min-cut outer line that fills the gaps between
  leftover walls, exit roads with ramparts where they cross, thin inner lines, tower spots, core ramparts); exit roads, then walls and ramparts, from RCL 2 (safe mode ends before RCL 3).
  Left: a full RCL 8 layout (labs, terminal, factory, nuker, power spawn) replacing the checkerboard; plans checked on
  10+ sample rooms.
- **Stage 4 (TL-15):** partly done with Stage 3: threat classes, tower focus fire and hold fire, barrier targets by
  RCL, towers stocked during attacks, hostile sighting WARNs, defenders with rampart hugging when towers cannot cope.
  Left: better safe mode rules, defenders for remote rooms,
  nuke response.
- **Stage 5 (TL-16):** scouting and room intel, remote mining, claiming new rooms. Today the bot only acts in
  rooms it owns. Avoid expanding toward the nuker owner south-east of E6S27.
- **Stage 6 (TL-17):** minerals, labs and boosts, terminal transfers, factory, power. Pick commodities by sale value.
- **Stage 7 (TL-18): the bot's main purpose.** Pixels first (TL-21), then terminal trading at RCL 6: sell surplus
  minerals, commodities and energy with a credit reserve, and turn surplus credits into keys and unlocks. Today the bot never trades.
- **Stage 8 (TL-19), low priority:** attacking weak rooms and invader cores with squads, only where it protects or grows income.
- **Stage 9 (TL-20): ongoing.** Done: per-process CPU in stats, heap caching (room index, structure ids, paths,
  cost matrices), plans in segment 91, construction skipped below bucket 1000, hourly, 4-times-daily and daily
  scheduled runs. Left: deeper profiling, throttling more processes on low bucket, a multi-room pass.
