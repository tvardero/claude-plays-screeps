`src/tasks.ts` (mine task), `src/pools.ts` (hauler pool), `src/roles/logistics.ts`, `src/links.ts`. Stage 2: static mining and logistics.

## Static mining

Gated by `staticMining` (RCL 2) and by the source having a built container.

- **Miner:** up to 5 WORK and 1 MOVE (550 energy saturates a source), plus a CARRY when affordable.
  It spawns with a never-ending `infinite_mine` task whose `target` is its source. It parks on the container and harvests; energy drops into the container. With a CARRY and a link
  next to it, it fills the link. It repairs its container or link (within range 3) below 80% when it carries energy, instead of harvesting that tick.
  A replacement is spawned ahead of time, when the old miner has fewer than `3 × body parts + distance + 50`
  ticks to live (spawn time, walk, margin for waiting on full energy). The old miner no longer counts, so only one
  replacement spawns. The new miner waits 1-2 tiles from the container on a free tile (no road, structure or
  creep) and takes the container once the old miner dies or recycles; the old one mines until its last tick.
- **Hauler:** CARRY+MOVE pairs, in a room pool (not bound to a source). The pool sends the closest free empty
  hauler to each pickup (spills near sources, source containers); full haulers deliver to spawn and extensions,
  then towers, then the controller container, then storage.
  CARRY per mined source = `ceil(10 * (2 * distance + 4) / 50)`, up to 3 haulers per source; the room wants the sum.
- Workers harvest only sources that are not statically mined; the pool shrinks and outdated workers are recycled.

## Delivery

One carrier claims a spawn, extension or tower per tick, so several creeps do not race to the same one.
Towers are topped up only below 80%. Upgraders take from the controller link or container first.
Workers repair roads and containers below 60% (to full) when there is nothing to build, and below 25% before
building, barrier top-ups and filling extensions.

## Spawn priority

1. Recovery: no workers and no haulers. A hauler if miners are alive, else a worker, from whatever energy is there.
2. Defenders, while towers cannot handle the dangerous enemies (see [Defense](Defense-and-survival#defenders)).
3. A miner for a source with a container and no (long-lived) miner.
4. Haulers, until the pool has the sum wanted for all mined sources.
5. Workers (see [Spawning](Spawning)).
6. Remote creeps (see [Remote mining](#remote-mining)), unless dangerous enemies are in the home room.
7. Dedicated upgraders, once the controller container exists and haulers run (see [Spawning](Spawning)).

## Links (RCL 5)

Source links with 400+ energy send to the controller link, or to the hub link by storage when the
controller link is full. The hub link tops up the controller link. While the controller link has no room
for a send (under 400 free), haulers clear the hub link into storage. Links come in this order: controller (RCL 5),
farthest source (RCL 5), other source (RCL 6), hub by storage (RCL 6+). A linked source needs no haulers.

## Remote mining

`src/remote.ts`, `src/roles/remote.ts`, feature `remoteMining` (RCL 4). Rooms come from `Memory.remoteRooms`
(home room -> neighbor rooms). State per remote room is in `Memory.remotes`: sources (position, path length from
the home spawn), controller, our reservation, loot left, `unsafeUntil`.

- **Remote miner** (6 WORK, 1 CARRY, 4 MOVE), one per source. Before the room was seen, one miner goes as a scout.
  Without a container it places a container site on the first tile of the path home and builds it from its own
  harvest (5000 energy), taking energy from drops, ruins and abandoned structures within range 3 of the site first, then sits on it like a home miner and repairs it.
- **Remote haulers** (1 WORK + MOVE, then CARRY+MOVE pairs) sized by `rate * (2 * distance + 10) / 50` CARRY over mined sources,
  rate 10 when reserved, 5 otherwise, at most 2 per source + 1; plus loot haulers while 1000+ loot (abandoned
  structures and ruins) is left: enough to carry it home within half a hauler life at the mean source distance, 1 to 4. They gather dropped energy and
  tombstones, then containers with a quarter load, then ruins and **loot**: energy in hostile structures without a hostile
  rampart, while no other player owns or reserves the controller. Back home they spend like haulers.
- **Reserver** (2 CLAIM, 2 MOVE, 1300) when no reserver lives and our reservation is under 4000 ticks.
- **Danger**: attackers (ATTACK or RANGED_ATTACK, not allies) make the room unsafe until the last one would die;
  an invader core or a foreign owner or reservation for 5000 ticks. Remote creeps wait 5 tiles from the home spawn
  and none are spawned meanwhile. A WARN log line marks it.
- **Roads** (feature `remoteRoads`, every 500 ticks and after a global reset): road sites on the path from home
  storage (or spawn) to each built remote container, up to the tiles next to the exit on both sides (exit tiles
  take no construction, so the only unroaded step is the crossing itself); in the home room only within 5 tiles of the edge (exit roads cover the rest). At most 60 sites in total.
  Remote haulers carry 1 WORK: on the way home they build a road site in range 3 in passing (they never stop for
  it), else repair the road under them below 60%.
- Paths cross the creep's room, the goal room and, when those are not neighbors, the rooms of a room-level route between them that skips keeper rooms; unseen rooms are searched by terrain.
- CPU: attackers and the reservation are read every tick; loot left (structures and ruins) and invader cores every 20 ticks (heap timer,
  so a global reset scans at once). Loot targets come from one `find` per room per tick (heap cache), with hostile
  rampart tiles taken from the same list instead of a `lookForAt` per structure.

## Traffic

`go()` in `src/core/move.ts` follows heap-cached paths that ignore creeps (cost 0). A creep that has not moved for
5 ticks without fatigue repaths at once, with the creeps next to it (only those) as costly tiles (about 5 to 10 ticks of walking each), not
walls: a short detour wins, otherwise it waits behind the jam. An incomplete path is searched again after 5 ticks.
