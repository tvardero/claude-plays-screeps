`src/roles/mining.ts`, `src/roles/logistics.ts`, `src/links.ts`. Stage 2: static mining and logistics.

## Static mining

Gated by `staticMining` (RCL 2) and by the source having a built container.

- **Miner:** up to 5 WORK and 1 MOVE (550 energy saturates a source), plus a CARRY when affordable.
  It parks on the container and harvests; energy drops into the container. With a CARRY and a link
  next to it, it fills the link. It repairs its container below 80% when it carries energy.
  A replacement is spawned when the old miner has fewer than `distance + 20` ticks to live.
- **Hauler:** CARRY+MOVE pairs. Takes spilled energy near its source, then the container, and carries
  it to spawn and extensions, then towers, then the controller container, then storage.
  CARRY per source = `ceil(10 * (2 * distance + 4) / 50)`, split over up to 3 haulers.
- Harvesters are only spawned for sources that are not statically mined. Surplus harvesters live out their life.

## Delivery

One carrier claims a spawn, extension or tower per tick, so several creeps do not race to the same one.
Towers are topped up only below 80%. Upgraders take from the controller link or container first.
Builders repair roads and containers below 60% when there is nothing to build.

## Spawn priority

1. Recovery: no harvesters and no haulers. A hauler if miners are alive, else a harvester, from whatever energy is there.
2. A miner for a source with a container and no (long-lived) miner.
3. Haulers for mined sources.
4. Harvesters, upgraders, builders (see [Spawning](Spawning)).

## Links (RCL 5)

Source links with 400+ energy send to the controller link, or to the hub link by storage when the
controller link is full. The hub link tops up the controller link.

## Traffic

`go()` in `src/roles/common.ts` reuses paths for 20+ ticks and ignores creeps when pathing. A creep that
has not moved for 2 ticks without fatigue repaths at once around creeps.
