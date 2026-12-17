/** Pure layout helpers, free of game objects so they are unit-testable. */

export interface Point {
  x: number;
  y: number;
}

/** True when a tile cannot hold a structure (natural wall, or occupied by something else). */
export type Blocked = (x: number, y: number) => boolean;

export const key = (x: number, y: number): string => `${x},${y}`;

export function range(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

const inBuildArea = (x: number, y: number): boolean => x >= 2 && x <= 47 && y >= 2 && y <= 47;

/**
 * Checkerboard slots around an anchor (the spawn) for extensions and towers, nearest first.
 * Slots share the anchor's diagonal parity, so every slot keeps orthogonal free neighbours
 * and creeps can always walk through the cluster. At range 1 that leaves only the 4 diagonal corners: the
 * orthogonal tiles are the spawn's road diamond, so the spawn is never boxed in.
 * `avoid` are tiles to keep clear (around sources, the controller, containers).
 */
export function stampSlots(anchor: Point, isWall: Blocked, avoid: ReadonlySet<string>, maxRange = 8): Point[] {
  const slots: Point[] = [];
  for (let r = 1; r <= maxRange; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if ((dx + dy) % 2 !== 0) continue;
        const x = anchor.x + dx;
        const y = anchor.y + dy;
        if (!inBuildArea(x, y) || isWall(x, y) || avoid.has(key(x, y))) continue;
        slots.push({ x, y });
      }
    }
  }
  // Within a ring, prefer tiles closer in straight-line distance (rounder cluster).
  return slots.sort(
    (a, b) =>
      range(a, anchor) - range(b, anchor) ||
      (a.x - anchor.x) ** 2 + (a.y - anchor.y) ** 2 - ((b.x - anchor.x) ** 2 + (b.y - anchor.y) ** 2),
  );
}

/** Tiles within `r` of `p`, as keys, used to keep space clear around important objects. */
export function around(p: Point, r: number): string[] {
  const out: string[] = [];
  for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) out.push(key(p.x + dx, p.y + dy));
  return out;
}

/**
 * Picks a tile at exactly `dist` from `target` that is buildable and closest to `toward`.
 * Fallback when no path is available.
 */
export function pickNear(target: Point, toward: Point, dist: number, isWall: Blocked): Point | null {
  let best: Point | null = null;
  let bestD = Infinity;
  for (let dx = -dist; dx <= dist; dx++) {
    for (let dy = -dist; dy <= dist; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== dist) continue;
      const x = target.x + dx;
      const y = target.y + dy;
      if (x < 1 || x > 48 || y < 1 || y > 48 || isWall(x, y)) continue;
      const d = (x - toward.x) ** 2 + (y - toward.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  }
  return best;
}

/** Walkable tiles next to a point (how many creeps can work a source at once). */
export function openTiles(p: Point, isWall: Blocked): number {
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if ((dx || dy) && !isWall(p.x + dx, p.y + dy)) n++;
    }
  }
  return n;
}

/** Order in which builders work on sites: economy first, roads last. */
export const BUILD_PRIORITY: Record<string, number> = {
  spawn: 0,
  extension: 1,
  tower: 2,
  container: 3,
  storage: 4,
  road: 9,
  // Barriers after roads: cheap to build (1 energy) but the line matters less than income.
  rampart: 10,
  constructedWall: 10,
};

export function buildPriority(type: string): number {
  return BUILD_PRIORITY[type] ?? 5;
}

const DIRS = [-1, 0, 1];

/**
 * 8-way flood fill from `start` over tiles that are not blocked (creeps move diagonally and can
 * pass between diagonally adjacent structures). Returns reachable tile keys.
 */
export function floodFill(start: Point, blocked: Blocked): Set<string> {
  const seen = new Set<string>([key(start.x, start.y)]);
  const queue: Point[] = [start];
  while (queue.length > 0) {
    const p = queue.pop()!;
    for (const dx of DIRS) {
      for (const dy of DIRS) {
        const x = p.x + dx;
        const y = p.y + dy;
        if ((!dx && !dy) || x < 0 || x > 49 || y < 0 || y > 49) continue;
        const k = key(x, y);
        if (seen.has(k) || blocked(x, y)) continue;
        seen.add(k);
        queue.push({ x, y });
      }
    }
  }
  return seen;
}

/** True when every target tile is reachable from `start` with `extra` also blocked. */
export function keepsAccess(start: Point, targets: Point[], blocked: Blocked, extra: Point): boolean {
  const ek = key(extra.x, extra.y);
  const fill = floodFill(start, (x, y) => blocked(x, y) || key(x, y) === ek);
  return targets.every((t) => fill.has(key(t.x, t.y)));
}
