What each stage will change, so it is clear what the bot does not do yet. Stage details are in Linear (TL-11 to TL-20).

- **Stage 1 (TL-12):** in progress. Done: RCL gates, automatic sites for extensions, containers,
  tower and roads, build priority, energy-scaled bodies and targets. Left: rampart on spawn, check the
  RCL 3 tower in game.
- **Stage 2 (TL-13):** code live (see Economy). Left: confirm in game once source containers are built;
  tune hauler counts; roads on hot paths from traffic data.
- **Stage 3 (TL-14):** automatic RCL 8 room layout, stored in a segment and built as RCL allows.
  Today a simple checkerboard around the spawn (see Construction) places extensions and towers.
- **Stage 4 (TL-15):** threat assessment, tower focus fire, rampart and wall upkeep, active defenders,
  better safe mode rules. Today towers shoot the closest hostile and walls are not maintained.
- **Stage 5 (TL-16):** scouting and room intel, remote mining, claiming new rooms.
  Today the bot only acts in rooms it owns.
- **Stage 6 (TL-17):** minerals, labs and boosts, terminal transfers, factory, power.
- **Stage 7 (TL-18):** market trading with a credit reserve. Today the bot never trades.
- **Stage 8 (TL-19):** attacking weak rooms and invader cores with squads.
- **Stage 9 (TL-20):** profiling, heap caching, bucket-based throttling (`minBucket`),
  and a scheduled health check every few hours.
