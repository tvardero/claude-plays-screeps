/**
 * Movement with paths cached in the global heap instead of creep Memory (moveTo's `_move`),
 * and one cached CostMatrix per room shared by every creep.
 */
const PATH_STYLE: PolyStyle = { stroke: "#ffffff", opacity: 0.25, lineStyle: "dashed" };
/**
 * Ticks without moving (and no fatigue) before a creep searches once around the creeps next to it. Paths ignore creeps
 * (cost 0): a creep in the way usually moves on, so the blocked creep waits this long first (person, 2026-12-19).
 */
const STUCK_TICKS = 5;
/** Matrix rebuilt after this many ticks, or when the room's structure count changes. */
const MATRIX_TTL = 500;
/**
 * Cost of a tile holding a creep on a stuck repath: worth about 5 to 10 ticks of walking (plain 2, road 1), so a
 * shorter detour wins and a longer one loses and the creep waits behind the jam (person, 2026-12-19). Creeps are not walls there: they move, and walls could make the goal
 * look unreachable (PathFinder then returns a partial path to some dead end).
 */
export const CREEP_COST = 15;
/** Ticks an incomplete path (goal not reached by the search) is walked before searching again. */
export const INCOMPLETE_RETRY = 5;

interface Traffic {
  x: number;
  y: number;
  stuck: number;
  dest?: string;
  path?: RoomPosition[];
  /** Set for an incomplete path: the tick to search again. */
  retry?: number;
}

const traffic: Record<string, Traffic> = {};
const matrices: Record<string, { time: number; count: number; matrix: CostMatrix }> = {};

/**
 * True when a structure (or one of our construction sites for it) stops our creeps. Our own sites of
 * obstacle types block our own creeps, but PathFinder does not know that, so they go in the matrix.
 */
export function blocksMovement(type: StructureConstant, myRampart = false): boolean {
  if (type === STRUCTURE_ROAD || type === STRUCTURE_CONTAINER) return false;
  if (type === STRUCTURE_RAMPART) return !myRampart;
  return true;
}

export function roomMatrix(roomName: string): CostMatrix | undefined {
  const room = Game.rooms[roomName];
  if (!room) return undefined;
  const all = room.find(FIND_STRUCTURES);
  const sites = room.find(FIND_MY_CONSTRUCTION_SITES);
  const count = all.length * 1000 + sites.length;
  const hit = matrices[roomName];
  if (hit && hit.count === count && Game.time - hit.time < MATRIX_TTL) return hit.matrix;
  const matrix = new PathFinder.CostMatrix();
  for (const s of all) {
    if (s.structureType === STRUCTURE_ROAD) {
      if (matrix.get(s.pos.x, s.pos.y) === 0) matrix.set(s.pos.x, s.pos.y, 1);
    } else if (blocksMovement(s.structureType, (s as StructureRampart).my)) {
      matrix.set(s.pos.x, s.pos.y, 255);
    }
  }
  for (const s of sites) if (blocksMovement(s.structureType, true)) matrix.set(s.pos.x, s.pos.y, 255);
  matrices[roomName] = { time: Game.time, count, matrix };
  return matrix;
}

/** Room matrix (structures, sites, roads) with every creep as a wall. */
export function withCreeps(roomName: string): CostMatrix | boolean {
  const base = roomMatrix(roomName);
  if (!base) return false;
  const m = base.clone();
  for (const c of Game.rooms[roomName].find(FIND_CREEPS)) m.set(c.pos.x, c.pos.y, 255);
  for (const c of Game.rooms[roomName].find(FIND_POWER_CREEPS)) m.set(c.pos.x, c.pos.y, 255);
  return m;
}

/** Tile cost with a creep standing on it: at least CREEP_COST, walls stay walls. Pure. */
export function creepTileCost(cost: number): number {
  return Math.max(cost, CREEP_COST);
}

/**
 * Room matrix (structures, sites, roads) with the creeps next to `at` as costly tiles: only those block the stuck
 * creep. Creeps farther away cost nothing, since they will have moved by the time it gets there.
 */
export function aroundCreeps(roomName: string, at: RoomPosition): CostMatrix | undefined {
  const base = roomMatrix(roomName);
  if (!base) return undefined;
  if (at.roomName !== roomName) return base;
  const m = base.clone();
  const room = Game.rooms[roomName];
  for (const c of [...room.find(FIND_CREEPS), ...room.find(FIND_POWER_CREEPS)]) {
    if (at.getRangeTo(c.pos) === 1) m.set(c.pos.x, c.pos.y, creepTileCost(m.get(c.pos.x, c.pos.y)));
  }
  return m;
}

/** When to search again after a search: never for a complete path, soon for an incomplete one. Pure. */
export function retryAt(incomplete: boolean, time: number): number | undefined {
  return incomplete ? time + INCOMPLETE_RETRY : undefined;
}

/** True for a source keeper room (sector tiles 4..6 on both axes, not the center 5,5). Pure. */
export function isKeeperRoom(name: string): boolean {
  const m = /^[WE](\d+)[NS](\d+)$/.exec(name);
  if (!m) return false;
  const x = Number(m[1]) % 10;
  const y = Number(m[2]) % 10;
  return x >= 4 && x <= 6 && y >= 4 && y <= 6 && !(x === 5 && y === 5);
}

/**
 * Rooms a path may cross: the creep's and the goal's, plus, when they are not neighbors, the rooms on a
 * room-level route between them that avoids keeper rooms.
 */
function allowedRooms(from: string, to: string): Set<string> {
  const rooms = new Set([from, to]);
  if (from === to || Object.values(Game.map.describeExits(from) ?? {}).includes(to)) return rooms;
  const route = Game.map.findRoute(from, to, { routeCallback: (name) => (isKeeperRoom(name) && name !== to ? Infinity : 1) });
  if (route !== ERR_NO_PATH) for (const step of route) rooms.add(step.room);
  return rooms;
}

function search(creep: Creep, goal: RoomPosition, range: number, avoidCreeps: boolean): PathFinderPath {
  const allowed = allowedRooms(creep.pos.roomName, goal.roomName);
  const res = PathFinder.search(
    creep.pos,
    { pos: goal, range },
    {
      plainCost: 2,
      swampCost: 10,
      maxOps: 4000,
      // Only the creep's room, the goal's room and the route between them: no detours through rooms nobody
      // checked (keeper rooms). Unseen rooms are searched by terrain alone.
      roomCallback: (name) => {
        if (!allowed.has(name)) return false;
        return (avoidCreeps ? aroundCreeps(name, creep.pos) : roomMatrix(name)) ?? new PathFinder.CostMatrix();
      },
    },
  );
  return res;
}

export interface GoOpts {
  /** Stop this far from the target (default 1). */
  range?: number;
}

/**
 * Moves toward `target` along a heap-cached path; repaths when the target changes, the creep is stuck (then around
 * creeps), or the cached path was incomplete and its retry tick came.
 */
export function go(creep: Creep, target: RoomPosition | { pos: RoomPosition }, opts: GoOpts = {}): void {
  const goal = target instanceof RoomPosition ? target : target.pos;
  const range = opts.range ?? 1;
  if (creep.pos.inRangeTo(goal, range) && creep.pos.roomName === goal.roomName) return;

  const t = (traffic[creep.name] ??= { x: -1, y: -1, stuck: 0 });
  if (t.x === creep.pos.x && t.y === creep.pos.y) {
    if (creep.fatigue === 0) t.stuck++;
  } else t.stuck = 0;
  t.x = creep.pos.x;
  t.y = creep.pos.y;

  const dest = `${goal.roomName}:${goal.x},${goal.y}:${range}`;
  const stuck = t.stuck >= STUCK_TICKS;
  const plan = (avoidCreeps: boolean): RoomPosition[] => {
    const res = search(creep, goal, range, avoidCreeps);
    t.retry = retryAt(res.incomplete, Game.time);
    return res.path;
  };
  if (!t.path || t.dest !== dest || stuck || (t.retry !== undefined && Game.time >= t.retry)) {
    t.path = plan(stuck);
    t.dest = dest;
    if (stuck) t.stuck = 0;
  }
  if (creep.moveByPath(t.path) === ERR_NOT_FOUND) {
    t.path = plan(false);
    creep.moveByPath(t.path);
  }
  if (Memory.visualizePaths && t.path.length > 0) {
    creep.room.visual.poly(
      t.path.filter((p) => p.roomName === creep.room.name),
      PATH_STYLE,
    );
  }
}

/** Drops heap state of dead creeps. */
export function cleanTraffic(): void {
  for (const name in traffic) if (!(name in Game.creeps)) delete traffic[name];
}
