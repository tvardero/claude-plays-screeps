import { blocksMovement, go } from "./core/move";

/** Parking spots are searched this far (range) from the home spawn. */
export const PARK_RADIUS = 8;

/**
 * Structures creeps fill, take from or work at, plus roads (the planned traffic lanes): parking next to them blocks
 * that work or narrows the lane. Built lazily (game globals).
 */
let serviced: ReadonlySet<StructureConstant> | undefined;
const servicedTypes = (): ReadonlySet<StructureConstant> =>
  (serviced ??= new Set<StructureConstant>([
    STRUCTURE_SPAWN,
    STRUCTURE_EXTENSION,
    STRUCTURE_STORAGE,
    STRUCTURE_TOWER,
    STRUCTURE_LINK,
    STRUCTURE_CONTAINER,
    STRUCTURE_TERMINAL,
    STRUCTURE_LAB,
    STRUCTURE_CONTROLLER,
    STRUCTURE_FACTORY,
    STRUCTURE_POWER_SPAWN,
    STRUCTURE_NUKER,
    STRUCTURE_ROAD,
  ]));

/** The 8 neighbor offsets. */
const RING: [number, number][] = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/**
 * True when a creep standing on (x, y) cuts a path: the passable neighbors fall into more than one group once the
 * tile itself is gone (neighbors connect when they touch, diagonals included). Pure.
 */
export function isChoke(
  x: number,
  y: number,
  passable: (x: number, y: number) => boolean,
): boolean {
  const open = RING.map(
    ([dx, dy]) => [x + dx, y + dy] as [number, number],
  ).filter(([nx, ny]) => passable(nx, ny));
  if (open.length < 2) return false;
  const seen = new Set<number>([0]);
  const queue = [0];
  while (queue.length > 0) {
    const i = queue.pop()!;
    for (let j = 0; j < open.length; j++) {
      if (seen.has(j)) continue;
      if (
        Math.max(
          Math.abs(open[i][0] - open[j][0]),
          Math.abs(open[i][1] - open[j][1]),
        ) <= 1
      ) {
        seen.add(j);
        queue.push(j);
      }
    }
  }
  return seen.size < open.length;
}

export interface ParkGrid {
  /** Walkable: not a terrain wall, no structure that stops our creeps. */
  passable(x: number, y: number): boolean;
  /** Nothing on the tile: no structure (roads and ramparts included) and no construction site. */
  bare(x: number, y: number): boolean;
  /** Next to (range 1) a serviced structure, a road, a source or a mineral. */
  serviced(x: number, y: number): boolean;
}

/**
 * Tiles where an idle creep stays out of the way, within `radius` of (cx, cy), nearest first: bare, not an exit
 * tile, not next to anything creeps work at or a road, and not a choke. Pure.
 */
export function parkSpots(
  cx: number,
  cy: number,
  radius: number,
  grid: ParkGrid,
): { x: number; y: number }[] {
  const spots: { x: number; y: number; d: number }[] = [];
  for (let x = Math.max(1, cx - radius); x <= Math.min(48, cx + radius); x++) {
    for (
      let y = Math.max(1, cy - radius);
      y <= Math.min(48, cy + radius);
      y++
    ) {
      if (!grid.passable(x, y) || !grid.bare(x, y) || grid.serviced(x, y))
        continue;
      if (isChoke(x, y, (px, py) => grid.passable(px, py))) continue;
      spots.push({ x, y, d: Math.max(Math.abs(x - cx), Math.abs(y - cy)) });
    }
  }
  return spots.sort((a, b) => a.d - b.d).map(({ x, y }) => ({ x, y }));
}

const cache: Record<string, { count: number; quiet: Uint8Array; spots?: { x: number; y: number }[] }> = {};

/**
 * Quiet tiles of a room (1 = a creep may stand there without getting in the way: the `parkSpots` rule over the whole
 * room). Heap cache, rebuilt when structures or sites change.
 */
function roomCache(room: Room): { count: number; quiet: Uint8Array; spots?: { x: number; y: number }[] } {
  const structures = room.find(FIND_STRUCTURES);
  const sites = room.find(FIND_CONSTRUCTION_SITES);
  const count = structures.length * 1000 + sites.length;
  const hit = cache[room.name];
  if (hit && hit.count === count) return hit;

  const terrain = room.getTerrain();
  const blocked = new Set<number>();
  const occupied = new Set<number>();
  const near = new Set<number>();
  const mark = (x: number, y: number) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) near.add((x + dx) * 50 + y + dy);
  };
  for (const s of structures) {
    const k = s.pos.x * 50 + s.pos.y;
    occupied.add(k);
    if (blocksMovement(s.structureType, (s as StructureRampart).my)) blocked.add(k);
    if (servicedTypes().has(s.structureType)) mark(s.pos.x, s.pos.y);
  }
  for (const s of sites) {
    const k = s.pos.x * 50 + s.pos.y;
    occupied.add(k);
    if (s.my && blocksMovement(s.structureType, true)) blocked.add(k);
  }
  for (const s of room.find(FIND_SOURCES)) mark(s.pos.x, s.pos.y);
  for (const m of room.find(FIND_MINERALS)) mark(m.pos.x, m.pos.y);

  const quiet = new Uint8Array(2500);
  for (const { x, y } of parkSpots(25, 25, 25, {
    passable: (x, y) => x >= 0 && y >= 0 && x <= 49 && y <= 49 && terrain.get(x, y) !== TERRAIN_MASK_WALL && !blocked.has(x * 50 + y),
    bare: (x, y) => !occupied.has(x * 50 + y),
    serviced: (x, y) => near.has(x * 50 + y),
  })) {
    quiet[x * 50 + y] = 1;
  }
  return (cache[room.name] = { count, quiet });
}

/** True when a creep may stand on (x, y) without getting in the way (see `parkSpots`). */
export function isQuietTile(room: Room, x: number, y: number): boolean {
  return roomCache(room).quiet[x * 50 + y] === 1;
}

/** Parking spots around a room's spawn, nearest first (from the room's cached quiet tiles). */
export function roomParkSpots(spawn: StructureSpawn): { x: number; y: number }[] {
  const c = roomCache(spawn.room);
  if (c.spots) return c.spots;
  const { x: cx, y: cy } = spawn.pos;
  const spots: { x: number; y: number; d: number }[] = [];
  for (let x = Math.max(1, cx - PARK_RADIUS); x <= Math.min(48, cx + PARK_RADIUS); x++) {
    for (let y = Math.max(1, cy - PARK_RADIUS); y <= Math.min(48, cy + PARK_RADIUS); y++) {
      if (c.quiet[x * 50 + y]) spots.push({ x, y, d: Math.max(Math.abs(x - cx), Math.abs(y - cy)) });
    }
  }
  return (c.spots = spots.sort((a, b) => a.d - b.d).map(({ x, y }) => ({ x, y })));
}

/**
 * Nearest quiet tile within `range` of `target` that no other creep holds. Null when there is none or the room is
 * not visible.
 */
export function quietSpotNear(creep: Creep, target: RoomPosition, range: number): RoomPosition | null {
  const room = Game.rooms[target.roomName];
  if (!room) return null;
  const { quiet } = roomCache(room);
  let best: RoomPosition | null = null;
  let bestD = Infinity;
  const here = creep.pos.roomName === target.roomName;
  for (let x = Math.max(1, target.x - range); x <= Math.min(48, target.x + range); x++) {
    for (let y = Math.max(1, target.y - range); y <= Math.min(48, target.y + range); y++) {
      if (!quiet[x * 50 + y]) continue;
      const d = here ? creep.pos.getRangeTo(x, y) : Math.max(Math.abs(x - target.x), Math.abs(y - target.y));
      if (d >= bestD) continue;
      if (room.lookForAt(LOOK_CREEPS, x, y).some((o) => o.name !== creep.name)) continue;
      best = new RoomPosition(x, y, room.name);
      bestD = d;
    }
  }
  return best;
}

/**
 * Waits (or works from range) near `target`: stays on a quiet tile within `range` of it, else walks to the nearest
 * free one, else just walks into range. Every creep that stands somewhere for a while goes through this or `park`,
 * so none stops on a road, rampart, choke or next to busy structures.
 */
export function standNear(creep: Creep, target: RoomPosition, range: number): void {
  const inRange = creep.pos.roomName === target.roomName && creep.pos.inRangeTo(target, range);
  if (inRange && isQuietTile(creep.room, creep.pos.x, creep.pos.y)) return;
  const spot = quietSpotNear(creep, target, range);
  if (spot) go(creep, spot, { range: 0 });
  else if (!inRange) go(creep, target, { range });
}

/**
 * Creep with nothing to do: parks on the nearest free parking spot around its home spawn (quiet tiles within
 * PARK_RADIUS). Stays put while its tile is still a spot.
 */
export function park(creep: Creep): void {
  const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (!spawn) return;
  const room = spawn.room;
  const spots = roomParkSpots(spawn);
  const home = creep.room.name === room.name;
  if (home && spots.some((s) => s.x === creep.pos.x && s.y === creep.pos.y)) return;
  let best: RoomPosition | null = null;
  let bestD = Infinity;
  for (const s of spots) {
    const d = home ? creep.pos.getRangeTo(s.x, s.y) : Math.max(Math.abs(s.x - spawn.pos.x), Math.abs(s.y - spawn.pos.y));
    if (d >= bestD) continue;
    if (room.lookForAt(LOOK_CREEPS, s.x, s.y).length > 0) continue;
    best = new RoomPosition(s.x, s.y, room.name);
    bestD = d;
  }
  if (best) go(creep, best, { range: 0 });
  else if (!creep.pos.inRangeTo(spawn, 4)) go(creep, spawn, { range: 4 });
}
