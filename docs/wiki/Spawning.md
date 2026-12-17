`src/spawning.ts`. For every owned room with an idle spawn, once per tick:

- **Body:** `workerBody(energy)`: `[WORK, CARRY, MOVE]` repeated as energy allows (at most 5 times),
  plus `CARRY, MOVE` when 100+ energy is left. 300 energy gives 1 WORK, 550 gives 2, 800 gives 4.
- **Targets** scale with WORK parts per full-budget body:
  - harvesters: `ceil(8 / WORK)` per source, capped by the free tiles around the source and 3; at least 2.
  - upgraders: 2 at RCL 1, 3 from RCL 2, 2 once bodies have 4+ WORK.
  - builders: 0 with no sites; 2 when more than 5000 energy of building is left and bodies are small; else 1.
- **Order:** the first role below target in harvester, upgrader, builder order is spawned.
  Only one creep per room per tick.
- **Normal:** waits until the room's energy is at full capacity, then spawns the biggest body.
- **Recovery:** if the room has no harvesters, it spawns a harvester with whatever energy
  is there (at least 200), so the room cannot stall waiting for energy that no one gathers.
- Creep names are role initial plus game time in base 36 (for example `h1abc`).
  Creep memory holds `role`, home `room` and current `task`.
