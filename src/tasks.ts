/**
 * Task objects. A creep's current task lives in `creep.memory.task` as `{ type, id, since, state? }`:
 * `type` picks the handler in `TASKS`, `id` is the target, `since` the start tick, and `state` holds only
 * type-specific parameters (see `TaskStates`; omitted when empty). Each handler has `validate` (target
 * still exists and still makes sense), `isDone` (finished) and `run` (one tick of work). Workers commit to
 * a task until it is done or invalid, then return to the free pool.
 */
import { buildPriority } from "./construction/layout";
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
  | "upgrade"
  | "mine";

type AnyTarget = _HasId & { pos: RoomPosition };

type None = Record<string, never>;

/** Type-specific task parameters (`task.state`). */
export interface TaskStates {
  harvest: None;
  wait: { range: number };
  pickup: None;
  take: None;
  deliver: { amount: number };
  build: None;
  repair: { until: number };
  stock: None;
  upgrade: None;
  mine: None;
}

interface TaskDef<S = Record<string, unknown>> {
  /** Target still exists and the task still makes sense. */
  validate(creep: Creep, target: AnyTarget | null, state: S): boolean;
  isDone(creep: Creep, target: AnyTarget | null, state: S): boolean;
  run(creep: Creep, target: AnyTarget | null, state: S): void;
}

const energy = (c: Creep) => c.store[RESOURCE_ENERGY];
const full = (c: Creep) => c.store.getFreeCapacity(RESOURCE_ENERGY) === 0;
const empty = (c: Creep) => energy(c) === 0;

/** Structures repaired up to this share once picked (picked below 60%). */
const REPAIR_TO = 0.9;
const REPAIR_BELOW = 0.6;

export const TASKS: { [K in TaskType]: TaskDef<TaskStates[K]> } = {
  harvest: {
    validate: (_c, t) => !!t && (t as Source).energy > 0,
    isDone: full,
    run: (c, t) => {
      if (c.harvest(t as Source) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  wait: {
    validate: (_c, t) => !!t,
    // Done as soon as a tile next to the source frees up.
    isDone: (_c, t) => (t as Source).pos.findInRange(FIND_CREEPS, 1).length < sourceSlots(t as Source),
    run: (c, t, st) => {
      if (!c.pos.inRangeTo(t!, st.range)) go(c, t!, { range: st.range });
    },
  },
  pickup: {
    validate: (_c, t) => !!t,
    isDone: full,
    run: (c, t) => {
      if (c.pickup(t as Resource) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  take: {
    validate: (_c, t) => !!t && (t as StructureContainer).store[RESOURCE_ENERGY] > 0,
    isDone: full,
    run: (c, t) => {
      if (c.withdraw(t as StructureContainer, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  deliver: {
    validate: (c, t) => !!t && needsEnergy(t as StructureExtension, c) > 0,
    isDone: empty,
    run: (c, t) => {
      if (c.transfer(t as StructureExtension, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  build: {
    validate: (_c, t) => !!t,
    isDone: empty,
    run: (c, t) => {
      if (c.build(t as ConstructionSite) === ERR_NOT_IN_RANGE) go(c, t!, { range: 3 });
    },
  },
  repair: {
    validate: (_c, t, st) => !!t && (t as Structure).hits < st.until,
    isDone: empty,
    run: (c, t) => {
      if (c.repair(t as Structure) === ERR_NOT_IN_RANGE) go(c, t!, { range: 3 });
    },
  },
  stock: {
    validate: (_c, t) => !!t && (t as StructureContainer).store.getFreeCapacity(RESOURCE_ENERGY) > 0,
    isDone: empty,
    run: (c, t) => {
      if (c.transfer(t as StructureContainer, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /**
   * Static miner: parks on the source's container and harvests forever (never done); energy drops into
   * the container. With a CARRY part and a link next to it, it fills the link; it repairs its container.
   */
  mine: {
    validate: (_c, t) => !!t,
    isDone: () => false,
    run: (c, t) => {
      const source = t as Source;
      const box = sourceContainer(source);
      const spot = box?.pos ?? source.pos;
      const range = box ? 0 : 1;
      if (c.pos.getRangeTo(spot) > range) return go(c, spot, { range });
      if (c.store.getCapacity() > 0) {
        const link = sourceLink(source);
        if (link && c.pos.isNearTo(link) && c.store.getFreeCapacity() === 0) c.transfer(link, RESOURCE_ENERGY);
        else if (box && box.hits < box.hitsMax * 0.8 && energy(c) > 0) {
          c.repair(box);
          return;
        }
      }
      c.harvest(source);
    },
  },
  upgrade: {
    validate: (_c, t) => !!t && (t as StructureController).my,
    isDone: empty,
    run: (c, t) => {
      if (c.upgradeController(t as StructureController) === ERR_NOT_IN_RANGE) go(c, t!, { range: 3 });
    },
  },
};

/** A picked task: type, target and its type-specific state. */
export type TaskPick = {
  [K in TaskType]: { type: K; target: AnyTarget } & (TaskStates[K] extends None ? { state?: undefined } : { state: TaskStates[K] });
}[TaskType];

// ---- pickers: choose the next task for a creep ----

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

/** Creeps per source with a harvest or wait task on it, this tick (heap). */
const harvestLoad = { time: -1, load: new Map<string, number>(), mined: new Set<string>() };
function refreshLoad(): void {
  if (harvestLoad.time === Game.time) return;
  harvestLoad.time = Game.time;
  harvestLoad.load.clear();
  harvestLoad.mined.clear();
  for (const c of Object.values(Game.creeps)) {
    const t = c.memory.task;
    if (!t?.id) continue;
    if (t.type === "harvest" || t.type === "wait") harvestLoad.load.set(t.id, (harvestLoad.load.get(t.id) ?? 0) + 1);
    else if (t.type === "mine") harvestLoad.mined.add(t.id);
  }
}
function loadOf(id: string): number {
  refreshLoad();
  return harvestLoad.load.get(id) ?? 0;
}

/** A source with a container and a miner on it (static mining). */
export function isMined(source: Source): boolean {
  refreshLoad();
  return harvestLoad.mined.has(source.id) && !!sourceContainer(source);
}

/**
 * Harvest the source with the lowest load per (free tiles + 1), skipping statically mined ones; or wait
 * 2 tiles away when every free tile is taken (one spare per source, so mining never pauses).
 */
export function pickHarvest(creep: Creep): TaskPick | null {
  const sources = creep.room.find(FIND_SOURCES).filter((s) => s.energy > 0 && !isMined(s));
  if (sources.length === 0) return null;
  const ratio = (s: Source) => loadOf(s.id) / (sourceSlots(s) + 1);
  const src = sources.reduce((a, b) => (ratio(a) <= ratio(b) ? a : b));
  harvestLoad.load.set(src.id, loadOf(src.id) + 1);
  const busy = !creep.pos.isNearTo(src) && src.pos.findInRange(FIND_CREEPS, 1).length >= sourceSlots(src);
  return busy ? { type: "wait", target: src, state: { range: 2 } } : { type: "harvest", target: src };
}

/** Any source with energy (last-resort gathering, even where a miner works). */
function pickAnyHarvest(creep: Creep): TaskPick | null {
  const src = creep.pos.findClosestByRange(FIND_SOURCES_ACTIVE);
  return src ? { type: "harvest", target: src } : null;
}

/** Energy for non-harvest jobs: controller link/container (upgraders), dropped, stores, else harvest. */
export function pickGather(creep: Creep, nearController: boolean): TaskPick | null {
  const need = creep.store.getFreeCapacity(RESOURCE_ENERGY);
  if (nearController) {
    const local = [controllerLink(creep.room), controllerContainer(creep.room)].find(
      (s): s is StructureLink | StructureContainer => !!s && s.store[RESOURCE_ENERGY] >= Math.min(need, 50),
    );
    if (local) return { type: "take", target: local };
  }
  const dropped = creep.pos.findClosestByRange(FIND_DROPPED_RESOURCES, {
    filter: (r) => r.resourceType === RESOURCE_ENERGY && r.amount >= Math.min(50, need),
  });
  if (dropped) return { type: "pickup", target: dropped };
  const stores = [
    ...structures<StructureContainer>(creep.room, STRUCTURE_CONTAINER),
    ...structures<StructureStorage>(creep.room, STRUCTURE_STORAGE),
  ].filter((s) => s.store[RESOURCE_ENERGY] >= need);
  const store = creep.pos.findClosestByRange(stores);
  if (store) return { type: "take", target: store };
  return pickHarvest(creep) ?? pickAnyHarvest(creep);
}

/** Storage with room, as the last place to put carried energy (haulers). */
export function pickStore(creep: Creep): TaskPick | null {
  const st = creep.room.storage;
  return st && st.store.getFreeCapacity(RESOURCE_ENERGY) > 0 ? { type: "stock", target: st } : null;
}

export function pickDeliver(creep: Creep): TaskPick | null {
  const target = claimFillTarget(creep);
  return target ? { type: "deliver", target, state: { amount: creep.store[RESOURCE_ENERGY] } } : null;
}

export function pickBuild(creep: Creep): TaskPick | null {
  const sites = roomIndex(creep.room).sites;
  if (sites.length === 0) return null;
  const top = Math.min(...sites.map((s) => buildPriority(s.structureType)));
  const site = creep.pos.findClosestByRange(sites.filter((s) => buildPriority(s.structureType) === top));
  return site ? { type: "build", target: site } : null;
}

export function pickRepair(creep: Creep): TaskPick | null {
  const damaged = [...structures(creep.room, STRUCTURE_ROAD), ...structures(creep.room, STRUCTURE_CONTAINER)].filter(
    (s) => s.hits < s.hitsMax * REPAIR_BELOW,
  );
  if (damaged.length === 0) return null;
  const target = damaged.reduce((a, b) => (a.hits / a.hitsMax <= b.hits / b.hitsMax ? a : b));
  return { type: "repair", target, state: { until: Math.floor(target.hitsMax * REPAIR_TO) } };
}

export function pickStock(creep: Creep): TaskPick | null {
  const box = controllerContainer(creep.room);
  return box && box.store.getFreeCapacity(RESOURCE_ENERGY) > 0 ? { type: "stock", target: box } : null;
}

export function pickUpgrade(creep: Creep): TaskPick | null {
  const ctrl = creep.room.controller;
  return ctrl?.my ? { type: "upgrade", target: ctrl } : null;
}

// ---- running ----

/** Stores a new task `{ type, id, since, state? }` and shows its bubble. */
export function assign(creep: Creep, pick: TaskPick): void {
  const task: NonNullable<CreepMemory["task"]> = { type: pick.type, id: pick.target.id as string, since: Game.time };
  if (pick.state) task.state = { ...pick.state };
  creep.memory.task = task;
  creep.say(bubble(pick.type), Memory.publicSay ?? false);
}

/** Handler for a task type, loosely typed for dispatch by name. */
function handler(type: string): TaskDef | undefined {
  return (TASKS as unknown as Record<string, TaskDef>)[type];
}

/**
 * Runs the creep's task if it is still valid and not done. Returns false when the creep needs a new task
 * (and clears the old one).
 */
export function runTask(creep: Creep): boolean {
  const task = creep.memory.task;
  const def = task ? handler(task.type) : undefined;
  if (!task || !def) return false;
  const st = task.state ?? {};
  const target = task.id ? (Game.getObjectById(task.id as Id<AnyTarget>) as AnyTarget | null) : null;
  if (!def.validate(creep, target, st) || def.isDone(creep, target, st)) {
    delete creep.memory.task;
    return false;
  }
  def.run(creep, target, st);
  return true;
}

/** Picks the first available task from `pickers`, assigns and runs it. */
export function startTask(creep: Creep, pickers: ((c: Creep) => TaskPick | null)[]): boolean {
  for (const pick of pickers) {
    const p = pick(creep);
    if (!p) continue;
    const def = handler(p.type)!;
    const st = (p.state ?? {}) as Record<string, unknown>;
    if (!def.validate(creep, p.target, st) || def.isDone(creep, p.target, st)) continue;
    assign(creep, p);
    def.run(creep, p.target, st);
    return true;
  }
  return false;
}
