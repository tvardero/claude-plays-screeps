`src/spawning.ts`. For every owned room with an idle spawn, once per tick:

- **Targets:** harvesters = 2 per source (min 2); upgraders = 2, or 3 from RCL 2;
  builders = 2 while there are construction sites, else 0.
- **Order:** the first role below target in harvester, upgrader, builder order is spawned.
  Only one creep per room per tick.
- **Body:** `[WORK, CARRY, MOVE]` repeated as energy allows, at most 5 times (15 parts).
- **Normal:** waits until the room's energy is at full capacity, then spawns the biggest body.
- **Recovery:** if the room has no harvesters, it spawns a harvester with whatever energy
  is there (at least 200), so the room cannot stall waiting for energy that no one gathers.
- Creep names are role initial plus game time in base 36 (for example `h1abc`).
  Creep memory holds `role` and home `room`.
