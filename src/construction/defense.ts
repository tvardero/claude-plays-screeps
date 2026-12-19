/**
 * Defense layout for a room, planned once and saved with the room plan (segment 91):
 * 1. The bottleneck: the fewest tiles that close every path from an exit to the core (spawn, planned
 *    extension slots, controller) by min-cut, nearest the exit among equal ones, with
 *    terrain walls, the leftover constructed walls and existing ramparts counted as already closed.
 *    Repeating "find a path from an exit, wall its narrowest point" until no path is left ends in the
 *    same place; the min-cut gets there in one pass and never uses more tiles than needed.
 *    Leftover walls that face the outside are part of the line and repaired like planned walls; those
 *    bounding inner pockets are kept at the inner target; cheap ones in no line are dismantled.
 * 2. Exit roads: a road from the spawn to each exit side. Where a road crosses the cut the tile gets a
 *    rampart (own creeps pass, hostiles do not); every other cut tile gets a wall (no decay upkeep).
 * 3. Lines behind it (`Memory.barrierLines`, default 2 in all): per entrance, the cut again from the line
 *    before it inward, at least 2 free tiles behind it, so every path from an exit to the core crosses one
 *    barrier per line. An entrance with no room for the next line before the core is skipped.
 * 4. Controller ring: walls on the free tiles next to the controller, so no claimer or attacker reaches it.
 * 5. Tower spots near the spawn that give the strongest combined fire on the weakest barrier tile.
 */
import { isForeign } from "./clear";
import { log } from "../core/log";
import { key, type Point } from "./layout";
import { canHoldBarrier, minCut } from "./mincut";
import { pickTowerSpots, range } from "../threat";

export interface BarrierLayer {
  walls: Point[];
  ramparts: Point[];
}

export interface DefensePlan extends BarrierLayer {
  /** Planner version (`DEFENSE_VERSION`); older plans are redone. */
  v?: number;
  /** Barrier lines asked for (outer included) when planned; a change of `Memory.barrierLines` redoes the plan. */
  lines?: number;
  /** Lines behind the outer one (`lines` - 1), each built once the one before it stands. */
  inner: BarrierLayer[];
  /** Leftover walls that face the outside (part of the barrier): repaired to the target like planned walls. */
  kept: Point[];
  /** Leftover walls bounding the inner lines' pockets: kept at the inner target. */
  innerKept: Point[];
  /** Leftover walls in no line, cheap to remove (`DISMANTLE_MAX_HITS`): dismantled to free paths. */
  dismantle: Point[];
  /** Road tiles from the spawn to each exit side (room edge tiles left out). */
  exitRoads: Point[];
  /** Walls on the free tiles next to the controller (a separate structure, not a line): no claimer or attacker reaches it. */
  controllerRing?: Point[];
  /** Tower spots, best first (up to 6). */
  towers: Point[];
}

/** Bump to redo every room's defense plan. 3: lines by Memory.barrierLines, gap between lines, core is spawn + slots + controller. 4: controller ring. */
export const DEFENSE_VERSION = 4;
/** Leftover walls above this many hits are left standing even when unneeded (dismantling is 50 hits per WORK per tick). */
export const DISMANTLE_MAX_HITS = 20_000;
/** Barrier lines per room (outer included) unless `Memory.barrierLines` says otherwise. */
export const DEFAULT_LINES = 2;
/** Free tiles between a line and the next one in (attackers between them stand in tower fire). */
export const LINE_GAP = 2;

/** Barrier lines to plan: `Memory.barrierLines`, at least 1. */
export function barrierLines(): number {
  const n = Memory.barrierLines;
  return typeof n === "number" && n >= 1 ? Math.floor(n) : DEFAULT_LINES;
}

/** Tower spots are picked among planned slots within this range of the spawn (core cover, short refills). */
const TOWER_RANGE = 4;

const toPoint = (p: RoomPosition): Point => ({ x: p.x, y: p.y });

function square(c: Point, r: number, out: Point[]): void {
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      const x = c.x + dx;
      const y = c.y + dy;
      if (x >= 0 && y >= 0 && x <= 49 && y <= 49) out.push({ x, y });
    }
  }
}

/** Splits tiles into groups of 8-way touching tiles (one group per entrance). Pure. */
export function groups(tiles: readonly Point[]): Point[][] {
  const left = new Map(tiles.map((t) => [key(t.x, t.y), t]));
  const out: Point[][] = [];
  for (const start of tiles) {
    if (!left.delete(key(start.x, start.y))) continue;
    const group = [start];
    for (let i = 0; i < group.length; i++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const k = key(group[i].x + dx, group[i].y + dy);
          const t = left.get(k);
          if (t && left.delete(k)) group.push(t);
        }
      }
    }
    out.push(group);
  }
  return out;
}

/**
 * Tiles in `closed` with a neighbour reachable from the room edge (or from the open tiles next to `starts`)
 * without crossing a closed or terrain-wall tile: the closed tiles that face that region. Pure.
 */
export function facingOutside(
  closed: readonly Point[],
  isWall: (x: number, y: number) => boolean,
  starts?: readonly Point[],
): Point[] {
  const shut = new Set(closed.map((c) => key(c.x, c.y)));
  const blocked = (x: number, y: number) => isWall(x, y) || shut.has(key(x, y));
  const seen = new Uint8Array(2500);
  const queue: number[] = [];
  const seed = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x <= 49 && y <= 49 && !blocked(x, y) && !seen[y * 50 + x]) {
      seen[y * 50 + x] = 1;
      queue.push(y * 50 + x);
    }
  };
  if (starts) for (const s of starts) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) seed(s.x + dx, s.y + dy);
  else for (let i = 0; i < 50; i++) for (const [x, y] of [[i, 0], [i, 49], [0, i], [49, i]]) seed(x, y);
  for (let q = 0; q < queue.length; q++) {
    const x = queue[q] % 50;
    const y = Math.floor(queue[q] / 50);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx > 49 || ny > 49 || seen[ny * 50 + nx] || blocked(nx, ny)) continue;
        seen[ny * 50 + nx] = 1;
        queue.push(ny * 50 + nx);
      }
    }
  }
  return closed.filter((c) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const nx = c.x + dx;
        const ny = c.y + dy;
        if (nx >= 0 && ny >= 0 && nx <= 49 && ny <= 49 && seen[ny * 50 + nx]) return true;
      }
    }
    return false;
  });
}

/** Tiles next to `c` that can hold a wall: not terrain, not a kept container or link, 2+ from the edge. Pure. */
export function ringTiles(c: Point, isTerrain: (x: number, y: number) => boolean, skip: ReadonlySet<string>): Point[] {
  const out: Point[] = [];
  square(c, 1, out);
  return out.filter((t) => (t.x !== c.x || t.y !== c.y) && canHoldBarrier(t.x, t.y) && !isTerrain(t.x, t.y) && !skip.has(key(t.x, t.y)));
}

export function planDefense(
  room: Room,
  anchor: Point,
  slots: readonly Point[],
  keep: readonly Point[],
  lines = DEFAULT_LINES,
): DefensePlan | null {
  const terrain = room.getTerrain();
  const closed = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (isForeign(s)) continue; // other players' ramparts are removed when their tile is needed
    if (s.structureType === STRUCTURE_WALL || s.structureType === STRUCTURE_RAMPART) closed.add(key(s.pos.x, s.pos.y));
  }
  const isClosed = (x: number, y: number) => terrain.get(x, y) === TERRAIN_MASK_WALL || closed.has(key(x, y));

  // The core: the spawn, the planned slots (extensions, towers, storage) and the tiles next to the controller.
  // Containers and links are not walled in, but never hold a barrier either.
  const protect: Point[] = [...slots];
  square(anchor, 1, protect);
  if (room.controller) square(toPoint(room.controller.pos), 1, protect);
  const keepKeys = new Set(keep.map((p) => key(p.x, p.y)));

  const cut = minCut(isClosed, protect, undefined, (x, y) => keepKeys.has(key(x, y)));
  if (!cut) {
    log.warn("construction", `${room.name}: no barrier line found (core too close to an exit)`);
    return null;
  }

  // Leftover walls facing the outside once the cut is closed: the rest of the outer line.
  const leftoverWalls = room.find(FIND_STRUCTURES, { filter: (s) => s.structureType === STRUCTURE_WALL });
  const leftover = new Set(leftoverWalls.map((s) => key(s.pos.x, s.pos.y)));
  const lineTiles = [...closed].map((k) => {
    const [x, y] = k.split(",").map(Number);
    return { x, y };
  });
  const isTerrain = (x: number, y: number) => terrain.get(x, y) === TERRAIN_MASK_WALL;
  const kept = facingOutside([...lineTiles, ...cut], isTerrain).filter((p) => leftover.has(key(p.x, p.y)));
  const keptKeys = new Set(kept.map((p) => key(p.x, p.y)));
  const innerKept: Point[] = [];

  // Lines behind the outer one: per entrance (a group of touching tiles of the line before), the cut again
  // inward with every line so far closed, at least `LINE_GAP` free tiles behind the line before. An entrance
  // with no room for it before the core gets no further line.
  const shutTiles = () =>
    [...closed].map((k) => {
      const [x, y] = k.split(",").map(Number);
      return { x, y };
    });
  const layers: Point[][] = [];
  let prev = facingOutside([...lineTiles, ...cut], isTerrain);
  cut.forEach((c) => closed.add(key(c.x, c.y)));
  for (let i = 1; i < lines && prev.length > 0; i++) {
    prev.forEach((c) => closed.add(key(c.x, c.y)));
    const gap = new Set<string>();
    for (const t of prev) {
      const near: Point[] = [];
      square(t, LINE_GAP, near);
      for (const n of near) gap.add(key(n.x, n.y));
    }
    const noBarrier = (x: number, y: number) => keepKeys.has(key(x, y)) || gap.has(key(x, y));
    const layer = new Map<string, Point>();
    for (const front of groups(prev)) {
      const inner = minCut(isClosed, protect, front, noBarrier);
      if (!inner || inner.length === 0) continue;
      for (const p of inner) layer.set(key(p.x, p.y), p);
      // Leftover walls bounding the pocket between this entrance's line and the new one.
      for (const w of facingOutside([...shutTiles(), ...inner], isTerrain, front)) {
        const k = key(w.x, w.y);
        if (leftover.has(k) && !keptKeys.has(k)) {
          keptKeys.add(k);
          innerKept.push(w);
        }
      }
    }
    if (layer.size === 0) break;
    layers.push([...layer.values()]);
    prev = [...layer.values()];
  }

  // Exit roads: existing roads cheap, obstacles and reserved slots blocked, the cut tiles passable.
  const matrix = new PathFinder.CostMatrix();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (isForeign(s)) continue;
    if (s.structureType === STRUCTURE_ROAD) matrix.set(s.pos.x, s.pos.y, 1);
    else if (s.structureType !== STRUCTURE_CONTAINER && s.structureType !== STRUCTURE_RAMPART) matrix.set(s.pos.x, s.pos.y, 255);
  }
  for (const sl of slots) matrix.set(sl.x, sl.y, 255);
  const origin = new RoomPosition(anchor.x, anchor.y, room.name);
  const roads = new Map<string, Point>();
  for (const find of [FIND_EXIT_TOP, FIND_EXIT_RIGHT, FIND_EXIT_BOTTOM, FIND_EXIT_LEFT] as const) {
    const exits = room.find(find);
    if (exits.length === 0) continue;
    const res = PathFinder.search(
      origin,
      exits.map((pos) => ({ pos, range: 0 })),
      { maxRooms: 1, plainCost: 2, swampCost: 10, roomCallback: () => matrix },
    );
    if (res.incomplete) continue;
    for (const p of res.path) {
      if (p.x <= 0 || p.y <= 0 || p.x >= 49 || p.y >= 49) continue;
      roads.set(key(p.x, p.y), toPoint(p));
      matrix.set(p.x, p.y, 1); // later sides reuse the road
    }
  }

  const split = (tiles: Point[]): BarrierLayer => {
    const layer: BarrierLayer = { walls: [], ramparts: [] };
    for (const c of tiles) (roads.has(key(c.x, c.y)) ? layer.ramparts : layer.walls).push(c);
    return layer;
  };
  const { walls, ramparts } = split(cut);
  // Leftover walls in no line only get in the way of paths: cheap ones are dismantled.
  const dismantle = leftoverWalls
    .filter((w) => !keptKeys.has(key(w.pos.x, w.pos.y)) && w.hits <= DISMANTLE_MAX_HITS)
    .map((w) => toPoint(w.pos));
  const inner = layers.map(split);

  const controllerRing = room.controller ? ringTiles(toPoint(room.controller.pos), isTerrain, keepKeys) : [];

  const existing = room.find(FIND_MY_STRUCTURES, { filter: (s) => s.structureType === STRUCTURE_TOWER }).map((s) => toPoint(s.pos));
  const used = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) if (s.structureType !== STRUCTURE_ROAD && !isForeign(s)) used.add(key(s.pos.x, s.pos.y));
  for (const s of room.find(FIND_MY_CONSTRUCTION_SITES)) if (s.structureType !== STRUCTURE_TOWER) used.add(key(s.pos.x, s.pos.y));
  const candidates = slots.filter((s) => range(s, anchor) <= TOWER_RANGE && !used.has(key(s.x, s.y)));
  const targets = [...cut, anchor];
  const max = CONTROLLER_STRUCTURES[STRUCTURE_TOWER][8];
  const towers = [...existing, ...pickTowerSpots(candidates, targets, Math.max(0, max - existing.length), anchor, existing)];

  log.info(
    "construction",
    `${room.name}: defense plan: ${walls.length} walls (+${kept.length} kept, +${innerKept.length} inner kept, ${dismantle.length} to dismantle), ${ramparts.length} ramparts, inner lines ${inner.map((l) => l.walls.length + l.ramparts.length).join("+") || "none"}, ${roads.size} exit road tiles, towers at ${towers.map((t) => `${t.x},${t.y}`).join(" ")}`,
  );
  return { v: DEFENSE_VERSION, lines, walls, ramparts, inner, kept, innerKept, dismantle, controllerRing, exitRoads: [...roads.values()], towers };
}
