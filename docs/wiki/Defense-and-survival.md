`src/defense.ts`, for every owned room:

- **Towers:** attack the closest hostile; else heal the closest hurt own creep;
  else, if above half energy, repair the closest structure below 75% hits
  (walls and ramparts excluded).
- **Safe mode:** activated only as a last resort, when all of these are true:
  a hostile with ATTACK, RANGED_ATTACK, WORK or CLAIM parts is in the room, a spawn
  or tower is damaged, no tower has energy to shoot, and safe mode is available and
  not on cooldown.

Survival guarantees today:

- Recovery spawning when harvesters are gone (see [Spawning](Spawning)).
- Harvesters fall back to build and upgrade, so energy is never wasted and the
  controller keeps progressing (no downgrade while creeps live).
- Process and creep isolation, so a bug in one system does not freeze the colony.
