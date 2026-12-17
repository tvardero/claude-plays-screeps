/**
 * Defense layout for a room, planned once and saved with the room plan (segment 91):
 * 1. The bottleneck: the fewest tiles that close every path from an exit to the core (min-cut), with
 *    terrain walls, the leftover constructed walls and existing ramparts counted as already closed.
 *    Repeating "find a path from an exit, wall its narrowest point" until no path is left ends in the
 *    same place; the min-cut gets there in one pass and never uses more tiles than needed.
 *    Leftover walls that face the outside are part of the line and repaired like planned walls; those
 *    bounding inner pockets are kept at the inner target; cheap ones in no line are dismantled.
 * 2. Exit roads: a road from the spawn to each exit side. Where a road crosses the cut the tile gets a
 *    rampart (own creeps pass, hostiles do not); every other cut tile gets a wall (no decay upkeep).
 * 3. Inner lines: per entrance, the cut again from the line before it inward, kept where it is at most
 *    7 tiles (up to 2 lines deep).
 * 4. Tower spots near the spawn that give the strongest combined fire on the weakest barrier tile.
 */
import { log } from "../core/log";
import { key, type Point } from "./layout";
import { minCut } from "./mincut";
import { pickTowerSpots, range } from "../threat";

export interface BarrierLayer {
  walls: Point[];
  ramparts: Point[];
}

export interface DefensePlan extends BarrierLayer {
  /** Thinner lines behind the outer one (each at most `MAX_INNER_TILES`), built once the outer line stands. */
  inner: BarrierLayer[];
  /** Leftover walls that face the outside (part of the barrier): repaired to the target like planned walls. */
  kept: Point[];
  /** Leftover walls bounding the inner lines' pockets: kept at the inner target. */
  innerKept: Point[];
  /** Leftover walls in no line, cheap to remove (`DISMANTLE_MAX_HITS`): dismantled to free paths. */
  dismantle: Point[];
  /** Road tiles from the spawn to each exit side (room edge tiles left out). */
  exitRoads: Point[];
  /** Tower spots, best first (up to 6). */
  towers: Point[];
}

/** Leftover walls above this many hits are left standing even when unneeded (dismantling is 50 hits per WORK per tick). */
export const DISMANTLE_MAX_HITS = 20_000;
/** An inner line is planned only while its bottleneck is this thin. */
export const MAX_INNER_TILES = 7;
const MAX_INNER_LAYERS = 2;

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

export function planDefense(
  room: Room,
  anchor: Point,
  slots: readonly Point[],
  keep: readonly Point[],
): DefensePlan | null {
  const terrain = room.getTerrain();
  const closed = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (s.structureType === STRUCTURE_WALL || s.structureType === STRUCTURE_RAMPART) closed.add(key(s.pos.x, s.pos.y));
  }
  const isClosed = (x: number, y: number) => terrain.get(x, y) === TERRAIN_MASK_WALL || closed.has(key(x, y));

  // The core: planned slots, the spawn, containers and links, and tiles next to sources, minerals, controller.
  const protect: Point[] = [...slots, ...keep];
  square(anchor, 1, protect);
  for (const o of [...room.find(FIND_SOURCES), ...room.find(FIND_MINERALS)]) square(toPoint(o.pos), 1, protect);
  if (room.controller) square(toPoint(room.controller.pos), 1, protect);

  const cut = minCut(isClosed, protect);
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

  // Inner lines: per entrance (a group of touching cut tiles), the cut again from that group inward,
  // with every line so far closed, kept while it stays thin.
  const layers: Point[][] = [];
  let fronts = groups(cut);
  for (let i = 0; i < MAX_INNER_LAYERS && fronts.length > 0; i++) {
    fronts.flat().forEach((c) => closed.add(key(c.x, c.y)));
    const layer = new Map<string, Point>();
    const next: Point[][] = [];
    for (const front of fronts) {
      const inner = minCut(isClosed, protect, front);
      if (!inner || inner.length === 0 || inner.length > MAX_INNER_TILES) continue;
      next.push(inner);
      for (const p of inner) layer.set(key(p.x, p.y), p);
      // Leftover walls bounding the pocket between this entrance's last line and its new one.
      const shut = [...closed].map((k) => {
        const [x, y] = k.split(",").map(Number);
        return { x, y };
      });
      for (const w of facingOutside([...shut, ...inner], isTerrain, front)) {
        const k = key(w.x, w.y);
        if (leftover.has(k) && !keptKeys.has(k)) {
          keptKeys.add(k);
          innerKept.push(w);
        }
      }
    }
    if (layer.size === 0) break;
    layers.push([...layer.values()]);
    fronts = next;
  }

  // Exit roads: existing roads cheap, obstacles and reserved slots blocked, the cut tiles passable.
  const matrix = new PathFinder.CostMatrix();
  for (const s of room.find(FIND_STRUCTURES)) {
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

  const existing = room.find(FIND_MY_STRUCTURES, { filter: (s) => s.structureType === STRUCTURE_TOWER }).map((s) => toPoint(s.pos));
  const used = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) if (s.structureType !== STRUCTURE_ROAD) used.add(key(s.pos.x, s.pos.y));
  for (const s of room.find(FIND_MY_CONSTRUCTION_SITES)) if (s.structureType !== STRUCTURE_TOWER) used.add(key(s.pos.x, s.pos.y));
  const candidates = slots.filter((s) => range(s, anchor) <= TOWER_RANGE && !used.has(key(s.x, s.y)));
  const targets = [...cut, anchor];
  const max = CONTROLLER_STRUCTURES[STRUCTURE_TOWER][8];
  const towers = [...existing, ...pickTowerSpots(candidates, targets, Math.max(0, max - existing.length), anchor, existing)];

  log.info(
    "construction",
    `${room.name}: defense plan: ${walls.length} walls (+${kept.length} kept, +${innerKept.length} inner kept, ${dismantle.length} to dismantle), ${ramparts.length} ramparts, inner lines ${inner.map((l) => l.walls.length + l.ramparts.length).join("+") || "none"}, ${roads.size} exit road tiles, towers at ${towers.map((t) => `${t.x},${t.y}`).join(" ")}`,
  );
  return { walls, ramparts, inner, kept, innerKept, dismantle, exitRoads: [...roads.values()], towers };
}
