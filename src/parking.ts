import { blocksMovement } from "./core/move";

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

const cache: Record<
  string,
  { count: number; spots: { x: number; y: number }[] }
> = {};

/** Parking spots around a room's spawn (heap cache, rebuilt when structures or sites change). */
export function roomParkSpots(
  spawn: StructureSpawn,
): { x: number; y: number }[] {
  const room = spawn.room;
  const structures = room.find(FIND_STRUCTURES);
  const sites = room.find(FIND_CONSTRUCTION_SITES);
  const count = structures.length * 1000 + sites.length;
  const hit = cache[room.name];
  if (hit && hit.count === count) return hit.spots;

  const terrain = room.getTerrain();
  const blocked = new Set<number>();
  const occupied = new Set<number>();
  const near = new Set<number>();
  const mark = (x: number, y: number) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) near.add((x + dx) * 50 + y + dy);
  };
  for (const s of structures) {
    const k = s.pos.x * 50 + s.pos.y;
    occupied.add(k);
    if (blocksMovement(s.structureType, (s as StructureRampart).my))
      blocked.add(k);
    if (servicedTypes().has(s.structureType)) mark(s.pos.x, s.pos.y);
  }
  for (const s of sites) {
    const k = s.pos.x * 50 + s.pos.y;
    occupied.add(k);
    if (s.my && blocksMovement(s.structureType, true)) blocked.add(k);
  }
  for (const s of room.find(FIND_SOURCES)) mark(s.pos.x, s.pos.y);
  for (const m of room.find(FIND_MINERALS)) mark(m.pos.x, m.pos.y);

  const spots = parkSpots(spawn.pos.x, spawn.pos.y, PARK_RADIUS, {
    passable: (x, y) =>
      x >= 0 &&
      y >= 0 &&
      x <= 49 &&
      y <= 49 &&
      terrain.get(x, y) !== TERRAIN_MASK_WALL &&
      !blocked.has(x * 50 + y),
    bare: (x, y) => !occupied.has(x * 50 + y),
    serviced: (x, y) => near.has(x * 50 + y),
  });
  cache[room.name] = { count, spots };
  return spots;
}
