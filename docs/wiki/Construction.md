`src/construction/` places construction sites. Nothing is placed by hand.

## RCL gates

`src/core/features.ts` lists every gated behavior with its roadmap stage and minimum RCL.
A feature switches on per room as soon as the room's controller reaches that level.
The `features` process remembers each room's RCL (`Memory.rooms[name].rcl`) and logs
which features a level-up enabled. Turn a feature off from the console with
`Memory.disabledFeatures = ["roads"]`.

| Feature | Stage | Min RCL | Does |
| --- | --- | --- | --- |
| `extensions` | 1 | 2 | Extension sites around the spawn |
| `sourceContainers` | 1 | 2 | A container next to each source |
| `controllerContainer` | 1 | 2 | A container in the controller's upgrade area (range 3, can be behind a wall), filled by haulers |
| `towers` | 1 | 3 | Tower sites next to the spawn |
| `roads` | 1 | 2 | Road diamonds around the spawn and storage, and roads from both to the containers, after extensions and containers |
| `staticMining` | 2 | 2 | Miners and haulers once a source has a container (see [Economy](Economy)) |
| `storage` | 2 | 4 | Storage in the nearest free slot by the spawn |
| `links` | 2 | 5 | Links: controller first, then sources farthest first, then next to storage |
| `barriers` | 3 | 2 | Walls on the min-cut line, ramparts where exit roads cross it; inner lines (`Memory.barrierLines`, default 2 in all) one after another (see [Defense](Defense-and-survival#defense-layout)) |
| `exitRoads` | 3 | 2 | Roads from the spawn to each exit side, after containers |
| `dismantleWalls` | 3 | 2 | `destroy()` cheap leftover walls (20k hits or less) that are in no barrier line, every 100 ticks, never with hostiles in the room |
| `coreRamparts` | 3 | 2 | Ramparts over spawn, towers, storage and terminal |
| `towerTargeting` | 3 | 3 | Informational: tower focus fire, hold fire and barrier upkeep (towers exist from RCL 3) |

## Planner versions

Each planned room stores the building planner version it was planned with, `vMAJOR.MINOR` (`src/construction/version.ts`):
owned rooms in their plan in segment 91, remote rooms in `Memory.remotes[room].ver`. A room keeps its version.

- Minor: a compatible change. A room on an older minor of the same major is upgraded in place: the plan parts that
  `MINOR_REDO` lists for every minor in between (layout, roads, links, defense, remote roads) are dropped and planned
  again; the rest stays.
- Major: a completely different layout, not compatible with other majors. A room on another major keeps its plan
  (repairs still use it), gets no new sites, and logs one WARN per global reset. `Memory.replanRooms = ["E6S27"]` replans
  it from scratch at the current version.
- New rooms get the current version. Plans made before versioning are `v1.0`. Current: `v1.0`.

## Planner

- Runs every 100 ticks, right after an RCL change, and after a global reset. Skipped when the CPU bucket is below 1000.
- The plan is cached in the global heap and saved to raw segment 91, so a global reset does not replan: checkerboard slots around the first spawn (range 2 to 10, same
  diagonal parity as the spawn, so every slot has free tiles to walk through). Tiles within 2 of sources,
  3 of the controller and 1 of containers stay clear.
- Container spots are the last step of a walkable path (constructed walls and structures respected) from the
  spawn to the source (range 1) or into the controller's upgrade area (range 3; it may be behind a wall). The
  controller container may shift one tile to have more free standing tiles in upgrade range around it.
- Towers go to the spots the defense plan picked (nearest slots if there is none); storage, then extensions take
  the nearest free slots that are not tower spots, up to what the RCL allows.
- Once containers are built: exit roads. Once extensions are built and every exit road tile has its road: core
  ramparts and the barrier lines (walls and ramparts also have the lowest build priority).
- Links go next to the controller container, next to each source container (farthest source first),
  then next to storage (on the side the storage roads keep free), never on a planned road.
- Order: extensions, then containers, then roads. Containers start once all extensions for the current RCL
  are built; roads once every planned container is built (no container site open, nothing left to place).
- Roads follow paths from the spawn to each container and never cross
  the first 66 slots (kept for RCL 8 extensions and towers). A road diamond fills the 4 orthogonal tiles next to the
  spawn and is placed before the paths. The spawn's 4 diagonal corners are the first slots (checkerboard parity);
  a road on a slot is removed when a building is due there.
- Storage is a second road hub: once it is built the roads are planned again, with paths from storage to the spawn
  and to each container, merging into roads already planned or built. Its free orthogonal sides get roads like the
  spawn's diamond, except the side farthest from the spawn that no path uses, which is kept for the hub link.
- Clearing (`src/construction/clear.ts`): planning treats other players' structures as free tiles. When a site is due
  on a tile, other players' structures there and ownerless leftovers in the way (containers off the container spots,
  roads off the road plan where a building goes) are removed with `destroy()`, never with hostiles in the room. One
  holding energy waits until creeps have taken it (workers loot them, see [Creep roles](Creep-roles)); the ruin keeps
  any other resources. Own structures, constructed walls (the defense plan handles those) and controllers, portals
  and the like are never removed. Ruins never block a site. The site follows on the next run.
- At most 10 open sites per room and 90 per account.
- Access check: before placing a non-walkable structure (anything but roads, containers, ramparts), an 8-way
  flood fill from the spawn (creeps move diagonally and pass between diagonal structures) must still reach
  every free tile next to sources, minerals and the controller. Placements that would cut one off are skipped.

## Building

Workers on `build` (and delivery workers with nothing to fill) build the highest-priority site, nearest first:
spawn, extension, tower, container, storage, others, road, then walls and ramparts.
