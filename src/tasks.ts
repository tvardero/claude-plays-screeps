/**
 * Tasks. A creep's current task is `creep.memory.task`, a flat object: `type` picks the logic in `TASKS`,
 * `target` is the target's id, fixed at assignment (never re-searched), `since` the start tick, and any other field is type-specific (`x`/`y` the standing tile for wait,
 * `until` for repair). No task means the creep is free and its pool (src/pools.ts) assigns one.
 * Each task's own logic decides when it ends (`ended`); pools may also erase a task (emergencies).
 */
import { roomIndex, structures } from "./core/cache";
import { go } from "./core/move";
import { bubble } from "./roles/common";
import { claimFillTarget, controllerContainer, controllerLink, needsEnergy, sourceContainer, sourceLink } from "./roles/logistics";

export type TaskType =
  | "harvest"
  | "wait"
  | "pickup"
  | "take"
  | "deliver"
  | "build"
  | "repair"
  | "stock"
  | "upgrade_controller"
  | "infinite_mine"
  | "recycle_self";

export type Task = NonNullable<CreepMemory["task"]>;
type Target = _HasId & { pos: RoomPosition };

export interface TaskDef {
  /** The task is over: its goal is met, the creep can't go on, or the target is gone. */
  ended(creep: Creep, target: Target | null, task: Task): boolean;
  /** One tick of work. */
  run(creep: Creep, target: Target | null, task: Task): void;
}

const energy = (c: Creep) => c.store[RESOURCE_ENERGY];
const full = (c: Creep) => c.store.getFreeCapacity(RESOURCE_ENERGY) === 0;
const empty = (c: Creep) => energy(c) === 0;

/** Energy stores next to the controller (link, container) that upgraders refill from. */
function controllerStores(room: Room): (StructureLink | StructureContainer)[] {
  return [controllerLink(room), controllerContainer(room)].filter(
    (s): s is StructureLink | StructureContainer => !!s && s.store[RESOURCE_ENERGY] > 0,
  );
}

export const TASKS: Record<TaskType, TaskDef> = {
  /** Ends when full, or the source is exhausted or gone. */
  harvest: {
    ended: (c, t) => !t || (t as Source).energy === 0 || full(c),
    run: (c, t) => {
      if (c.harvest(t as Source) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /**
   * Spare harvester near a busy source. Walks to range 2 and stands still there on a free
   * tile (no structure, site, creep or other object, not next to the source), kept in `x`/`y`, and steps
   * off when that tile gets taken. Ends when a tile next to the source frees up.
   */
  wait: {
    ended: (_c, t) => !t || (t as Source).pos.findInRange(FIND_CREEPS, 1).length < sourceSlots(t as Source),
    run: (c, t, task) => runWait(c, t as Source, task),
  },
  /** Ends when the pile is gone or the creep is full. */
  pickup: {
    ended: (c, t) => !t || full(c),
    run: (c, t) => {
      if (c.pickup(t as Resource) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /** Withdraw from a container, link, storage, tombstone or ruin. Ends when it is empty or the creep is full. */
  take: {
    ended: (c, t) => !t || (t as StructureContainer).store[RESOURCE_ENERGY] === 0 || full(c),
    run: (c, t) => {
      if (c.withdraw(t as StructureContainer, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /** Fill a spawn, extension or tower. Ends when the creep is empty or the target needs nothing more. */
  deliver: {
    ended: (c, t) => !t || empty(c) || needsEnergy(t as StructureExtension, c) <= 0,
    run: (c, t) => {
      if (c.transfer(t as StructureExtension, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /** Ends when the creep is empty or the site is finished. */
  build: {
    ended: (c, t) => !t || empty(c),
    run: (c, t) => {
      if (c.build(t as ConstructionSite) === ERR_NOT_IN_RANGE) go(c, t!, { range: 3 });
    },
  },
  /** Ends when the creep is empty or the structure reaches `until` hits. */
  repair: {
    ended: (c, t, task) => !t || empty(c) || (t as Structure).hits >= (task.until ?? (t as Structure).hitsMax),
    run: (c, t) => {
      if (c.repair(t as Structure) === ERR_NOT_IN_RANGE) go(c, t!, { range: 3 });
    },
  },
  /** Put energy into a container or storage. Ends when the creep is empty or the target is full. */
  stock: {
    ended: (c, t) => !t || empty(c) || (t as StructureContainer).store.getFreeCapacity(RESOURCE_ENERGY) === 0,
    run: (c, t) => {
      if (c.transfer(t as StructureContainer, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /**
   * Upgrade the controller. An empty upgrader refills from the controller link or container and keeps
   * upgrading; ends when it is empty and those are empty too.
   */
  upgrade_controller: {
    ended: (c, t) => !t || !(t as StructureController).my || (empty(c) && controllerStores(c.room).length === 0),
    run: (c, t) => {
      if (empty(c)) {
        const store = c.pos.findClosestByRange(controllerStores(c.room));
        if (store && c.withdraw(store, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, store);
        return;
      }
      const ctrl = t as StructureController;
      if (c.upgradeController(ctrl) === ERR_NOT_IN_RANGE) go(c, ctrl, { range: 3 });
      // Top up from an adjacent controller store while upgrading, to never walk away.
      else if (c.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
        const near = controllerStores(c.room).find((s) => c.pos.isNearTo(s));
        if (near) c.withdraw(near, RESOURCE_ENERGY);
      }
    },
  },
  /**
   * Static miner: parks on the source's container and harvests forever (never ends); energy drops into
   * the container. With a CARRY part and a link next to it, it fills the link; it repairs its container.
   */
  infinite_mine: {
    ended: () => false,
    run: (c, t) => {
      if (!t) return;
      const source = t as Source;
      const box = sourceContainer(source);
      const spot = box?.pos ?? source.pos;
      const range = box ? 0 : 1;
      if (c.pos.getRangeTo(spot) > range) return go(c, spot, { range });
      if (c.store.getCapacity() > 0) {
        const link = sourceLink(source);
        if (link && c.pos.isNearTo(link) && full(c)) c.transfer(link, RESOURCE_ENERGY);
        else if (box && box.hits < box.hitsMax * 0.8 && energy(c) > 0) {
          c.repair(box);
          return;
        }
      }
      c.harvest(source);
    },
  },

  /**
   * Walk to the spawn in `target`, drop energy into a spawn or extension passed on the way, and get
   * recycled. Never ends: the creep dies. Set without a target (by hand), the closest own spawn is used.
   */
  recycle_self: {
    ended: () => false,
    run: (c, t, task) => {
      let spawn = t as StructureSpawn | null;
      if (!spawn) {
        const home = Game.rooms[c.memory.homeRoom];
        spawn = c.pos.findClosestByRange(FIND_MY_SPAWNS) ?? home?.find(FIND_MY_SPAWNS)[0] ?? null;
        if (!spawn) return;
        task.target = spawn.id;
      }
      if (energy(c) > 0) {
        const fill = claimFillTarget(c);
        if (fill && c.pos.isNearTo(fill)) c.transfer(fill, RESOURCE_ENERGY);
      }
      if (spawn.recycleCreep(c) === ERR_NOT_IN_RANGE) go(c, spawn);
    },
  },
};

// ---- wait spot ----

/** Range from the source within which a waiting creep stands still. */
const WAIT_RANGE = 2;

/** Free tile to stand on: at range 2 (WAIT_RANGE) of the source, not a wall, nothing on it but this creep. */
function freeSpot(room: Room, x: number, y: number, source: Source, self: Creep): boolean {
  if (x < 1 || y < 1 || x > 48 || y > 48) return false;
  const r = Math.max(Math.abs(x - source.pos.x), Math.abs(y - source.pos.y));
  if (r < 2 || r > WAIT_RANGE) return false;
  if (room.getTerrain().get(x, y) === TERRAIN_MASK_WALL) return false;
  return room.lookAt(x, y).every((o) => o.type === LOOK_TERRAIN || o.type === LOOK_FLAGS || (o.type === LOOK_CREEPS && o.creep!.name === self.name));
}

function runWait(c: Creep, source: Source | null, task: Task): void {
  if (!source) return;
  if (c.pos.getRangeTo(source) > WAIT_RANGE) {
    delete task.x;
    delete task.y;
    // Far away: just walk; within a few tiles, pick the exact free tile and walk to it.
    if (c.pos.getRangeTo(source) > WAIT_RANGE + 2) return go(c, source, { range: WAIT_RANGE });
  }
  if (task.x !== undefined && task.y !== undefined) {
    if (c.pos.x === task.x && c.pos.y === task.y) return; // standing still
    if (freeSpot(c.room, task.x, task.y, source, c)) return go(c, new RoomPosition(task.x, task.y, c.room.name), { range: 0 });
  }
  // Pick a spot: where it stands if that is free, else the closest free tile in range.
  if (freeSpot(c.room, c.pos.x, c.pos.y, source, c)) {
    task.x = c.pos.x;
    task.y = c.pos.y;
    return;
  }
  let best: { x: number; y: number; d: number } | null = null;
  for (let dx = -WAIT_RANGE; dx <= WAIT_RANGE; dx++) {
    for (let dy = -WAIT_RANGE; dy <= WAIT_RANGE; dy++) {
      const x = source.pos.x + dx;
      const y = source.pos.y + dy;
      const d = Math.max(Math.abs(x - c.pos.x), Math.abs(y - c.pos.y));
      if ((!best || d < best.d) && freeSpot(c.room, x, y, source, c)) best = { x, y, d };
    }
  }
  if (!best) return;
  task.x = best.x;
  task.y = best.y;
  go(c, new RoomPosition(best.x, best.y, c.room.name), { range: 0 });
}

// ---- source bookkeeping ----

/** Free walkable tiles around a source, cached in the heap (terrain never changes). */
const slotCache: Record<string, number> = {};
export function sourceSlots(source: Source): number {
  if (slotCache[source.id] !== undefined) return slotCache[source.id];
  const terrain = source.room.getTerrain();
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if ((dx || dy) && terrain.get(source.pos.x + dx, source.pos.y + dy) !== TERRAIN_MASK_WALL) n++;
    }
  }
  return (slotCache[source.id] = n);
}

/** Per tick (heap): creeps holding each task type, creeps per target, mined sources. */
const census = {
  time: -1,
  byType: new Map<string, number>(),
  byTarget: new Map<string, number>(),
  mined: new Set<string>(),
};
function refresh(): void {
  if (census.time === Game.time) return;
  census.time = Game.time;
  census.byType.clear();
  census.byTarget.clear();
  census.mined.clear();
  for (const c of Object.values(Game.creeps)) count(c, c.memory.task, 1);
}
function count(c: Creep, t: Task | undefined, k: number): void {
  if (!t) return;
  const key = `${c.memory.homeRoom}:${t.type}`;
  census.byType.set(key, (census.byType.get(key) ?? 0) + k);
  if (t.target) census.byTarget.set(t.target, (census.byTarget.get(t.target) ?? 0) + k);
  if (t.type === "infinite_mine" && t.target) census.mined.add(t.target);
}

/** Creeps of this home room holding a task of this type now. */
export function holding(room: string, type: TaskType): number {
  refresh();
  return census.byType.get(`${room}:${type}`) ?? 0;
}

/** Creeps whose task targets this id now. */
export function targeting(id: string): number {
  refresh();
  return census.byTarget.get(id) ?? 0;
}

/** A source with a container and a miner on it (static mining). */
export function isMined(source: Source): boolean {
  refresh();
  return census.mined.has(source.id) && !!sourceContainer(source);
}

// ---- assigning and running ----

/** Gives the creep a task and shows its bubble. Extra fields (`range`, `until`) go on the task as is. */
export function setTask(creep: Creep, type: TaskType, target: Target, extra: Partial<Task> = {}): Task {
  refresh();
  count(creep, creep.memory.task, -1);
  const task: Task = { type, target: target.id as string, since: Game.time, ...extra };
  creep.memory.task = task;
  count(creep, task, 1);
  creep.say(bubble(type), Memory.publicSay ?? false);
  return task;
}

/** Erases the creep's task: it is free again. */
export function clearTask(creep: Creep): void {
  refresh();
  count(creep, creep.memory.task, -1);
  delete creep.memory.task;
}

function targetOf(task: Task): Target | null {
  return task.target ? (Game.getObjectById(task.target as Id<Target>) as Target | null) : null;
}

/** True when the creep's task has ended (or is unknown). Does not clear it. */
export function taskEnded(creep: Creep): boolean {
  const task = creep.memory.task;
  const def = task ? (TASKS as Record<string, TaskDef>)[task.type] : undefined;
  return !task || !def || def.ended(creep, targetOf(task), task);
}

/**
 * Runs one tick of the creep's task. When the task has ended, clears it and returns false: the creep is
 * free and its pool picks the next task.
 */
export function runTask(creep: Creep): boolean {
  if (taskEnded(creep)) {
    if (creep.memory.task) clearTask(creep);
    return false;
  }
  const task = creep.memory.task!;
  TASKS[task.type as TaskType].run(creep, targetOf(task), task);
  return true;
}

// ---- finders used by pool conditions ----

/** Closest dropped energy pile worth picking up that no other creep is already after. */
export function findDropped(creep: Creep, min = 50): Resource | null {
  return creep.pos.findClosestByRange(FIND_DROPPED_RESOURCES, {
    filter: (r) => r.resourceType === RESOURCE_ENERGY && r.amount >= min && targeting(r.id) * 50 < r.amount,
  });
}

/** Closest tombstone or ruin holding energy that no other creep is already emptying. */
export function findRemains(creep: Creep, min = 20): Tombstone | Ruin | null {
  const has = (r: Tombstone | Ruin) => r.store[RESOURCE_ENERGY] >= min && targeting(r.id) * 50 < r.store[RESOURCE_ENERGY];
  const all: (Tombstone | Ruin)[] = [...creep.room.find(FIND_TOMBSTONES, { filter: has }), ...creep.room.find(FIND_RUINS, { filter: has })];
  return creep.pos.findClosestByRange(all);
}

/** Non-exhausted, not statically mined source with a free tile, least loaded first. */
export function findHarvestSpot(creep: Creep): Source | null {
  const open = creep.room
    .find(FIND_SOURCES)
    .filter((s) => s.energy > 0 && !isMined(s) && targeting(s.id) < sourceSlots(s));
  if (open.length === 0) return null;
  return open.reduce((a, b) => (targeting(a.id) / sourceSlots(a) <= targeting(b.id) / sourceSlots(b) ? a : b));
}

/** A busy, non-exhausted source that still has room for its one spare waiting nearby. */
export function findWaitSpot(creep: Creep): Source | null {
  const spare = creep.room
    .find(FIND_SOURCES)
    .filter((s) => s.energy > 0 && !isMined(s) && targeting(s.id) === sourceSlots(s));
  return creep.pos.findClosestByRange(spare);
}

/** Closest storage or container (not a source container while a hauler pool covers it) with energy to give. */
export function findStore(creep: Creep): StructureStorage | StructureContainer | null {
  const need = creep.store.getFreeCapacity(RESOURCE_ENERGY);
  const stores = [
    ...structures<StructureStorage>(creep.room, STRUCTURE_STORAGE),
    ...structures<StructureContainer>(creep.room, STRUCTURE_CONTAINER),
  ].filter((s) => s.store[RESOURCE_ENERGY] >= Math.min(need, 100));
  return creep.pos.findClosestByRange(stores);
}

/** Damaged own tower or spawn, most damaged first. */
export function findCriticalRepair(room: Room): StructureTower | StructureSpawn | null {
  const damaged = [
    ...structures<StructureTower>(room, STRUCTURE_TOWER),
    ...structures<StructureSpawn>(room, STRUCTURE_SPAWN),
  ].filter((s) => s.my && s.hits < s.hitsMax && targeting(s.id) === 0);
  return damaged.length ? damaged.reduce((a, b) => (a.hits / a.hitsMax <= b.hits / b.hitsMax ? a : b)) : null;
}

/** Roads and containers below `below` of their hits, most damaged first. */
export function findRepair(room: Room, below = 0.6): Structure | null {
  const damaged = [...structures(room, STRUCTURE_ROAD), ...structures(room, STRUCTURE_CONTAINER)].filter(
    (s) => s.hits < s.hitsMax * below && targeting(s.id) === 0,
  );
  return damaged.length ? damaged.reduce((a, b) => (a.hits / a.hitsMax <= b.hits / b.hitsMax ? a : b)) : null;
}

/** Closest construction site of the most urgent type. */
export function findSite(creep: Creep, priority: (t: BuildableStructureConstant) => number): ConstructionSite | null {
  const sites = roomIndex(creep.room).sites;
  if (sites.length === 0) return null;
  const top = Math.min(...sites.map((s) => priority(s.structureType)));
  return creep.pos.findClosestByRange(sites.filter((s) => priority(s.structureType) === top));
}
