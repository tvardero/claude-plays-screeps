/**
 * Task objects. A creep's current task lives in `creep.memory.task` as `{ type, state }`:
 * `type` picks the handler in `TASKS`, `state` holds that task's arguments (target id, start tick and
 * per-type parameters, see `TaskStates`). Each handler has `validate` (target still exists and still
 * makes sense), `isDone` (finished) and `run` (one tick of work). Workers commit to a task until it is
 * done or invalid, then return to the free pool.
 */
import { buildPriority } from "./construction/layout";
import { roomIndex, structures } from "./core/cache";
import { go } from "./core/move";
import { assignSource, bubble, sourceSlots } from "./roles/common";
import { claimFillTarget, controllerContainer, controllerLink, needsEnergy } from "./roles/logistics";

export type TaskType =
  | "harvest"
  | "wait"
  | "pickup"
  | "take"
  | "deliver"
  | "build"
  | "repair"
  | "stock"
  | "upgrade";

type AnyTarget = _HasId & { pos: RoomPosition };

/** State every task carries. */
export interface BaseState {
  /** Target object id. */
  id: string;
  /** Tick the task started. */
  since: number;
}

/** Per-type task state (arguments and parameters). */
export interface TaskStates {
  harvest: BaseState;
  wait: BaseState & { range: number };
  pickup: BaseState;
  take: BaseState;
  deliver: BaseState & { amount: number };
  build: BaseState;
  repair: BaseState & { until: number };
  stock: BaseState;
  upgrade: BaseState;
}

interface TaskDef<S extends BaseState = BaseState> {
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
  upgrade: {
    validate: (_c, t) => !!t && (t as StructureController).my,
    isDone: empty,
    run: (c, t) => {
      if (c.upgradeController(t as StructureController) === ERR_NOT_IN_RANGE) go(c, t!, { range: 3 });
    },
  },
};

/** A picked task: type, target and any extra state parameters. */
export type TaskPick = {
  [K in TaskType]: { type: K; target: AnyTarget; params?: Omit<TaskStates[K], keyof BaseState> };
}[TaskType];

// ---- pickers: choose the next task for a creep ----

/** Harvest the assigned source, or wait near it when every free tile is taken. */
export function pickHarvest(creep: Creep): TaskPick | null {
  const src = assignSource(creep);
  if (!src) return null;
  const busy = !creep.pos.isNearTo(src) && src.pos.findInRange(FIND_CREEPS, 1).length >= sourceSlots(src);
  return busy ? { type: "wait", target: src, params: { range: 2 } } : { type: "harvest", target: src };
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
  return pickHarvest(creep);
}

export function pickDeliver(creep: Creep): TaskPick | null {
  const target = claimFillTarget(creep);
  return target ? { type: "deliver", target, params: { amount: creep.store[RESOURCE_ENERGY] } } : null;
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
  return { type: "repair", target, params: { until: Math.floor(target.hitsMax * REPAIR_TO) } };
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

function stateOf(pick: TaskPick): BaseState {
  return { id: pick.target.id as string, since: Game.time, ...(pick.params ?? {}) };
}

/** Stores a new task `{ type, state }` and shows its bubble. */
export function assign(creep: Creep, pick: TaskPick): void {
  creep.memory.task = { type: pick.type, state: stateOf(pick) as BaseState & Record<string, unknown> };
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
  if (!task || !def || !task.state) return false;
  const st = task.state as BaseState;
  const target = st.id ? (Game.getObjectById(st.id as Id<AnyTarget>) as AnyTarget | null) : null;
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
    const st = stateOf(p);
    if (!def.validate(creep, p.target, st) || def.isDone(creep, p.target, st)) continue;
    assign(creep, p);
    def.run(creep, p.target, st);
    return true;
  }
  return false;
}
