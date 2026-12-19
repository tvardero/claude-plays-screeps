/**
 * Free pools. A worker or hauler with no task is free. The pools process runs every free creep through
 * its pool's ordered conditions; the first condition that passes and finds a target assigns the task.
 * None pass: the creep is skipped and stays free (parks near the spawn). Conditions see the creep's
 * position and cargo and the room's state (`PoolCtx`). Tasks are never interrupted from outside.
 * Haulers: each pickup goes to the closest free empty hauler; carrying haulers run `HAULER_CONDITIONS`.
 * Miners are not pooled: their `infinite_mine` task never ends.
 */
import { buildPriority } from "./construction/layout";
import { isCriticalRoom, mayRun, noteShed, roomsByImportance } from "./core/budget";
import { claimFillTarget } from "./roles/logistics";
import { inDefense } from "./defense";
import {
  findBarrierRepair,
  findCriticalRepair,
  findDecayRepair,
  DECAY_CRITICAL_BELOW,
  DECAY_REPAIR_BELOW,
  findEmergencyDeliver,
  findHarvestSpot,
  harvestFields,
  isMined,
  sourceSlots,
  targeting,
  TASKS,
  findLoose,
  findLoot,
  findRepair,
  findSite,
  findControllerContainer,
  findStorage,
  findStore,
  findHaulSource,
  holding,
  planned,
  setNext,
  setTask,
  type TaskType,
  DEDICATED_UPGRADERS,
  upgraders,
} from "./tasks";

/** A free creep carrying under this share of its capacity gathers; at or above it, it spends. */
export const LOW_SHARE = 0.25;

/** What a condition sees for one free creep, now or as predicted after its current task (`virtual`). */
export interface PoolCtx {
  room: Room;
  creep: Creep;
  /** Where the creep is (now, or at its current task's target when predicting). */
  pos: RoomPosition;
  /** Carries some energy. */
  carrying: boolean;
  /** Carries under `LOW_SHARE` of its capacity: gathers (tops up) before spending. */
  low: boolean;
  /** Workers of this room holding each task type now (current tasks only). */
  holding: (type: TaskType) => number;
  /** Predicting a nextTask: no reservations or claims, harvest goes to the closest source. */
  virtual: boolean;
}

/** A task a condition found: type, target and extra fields. */
export interface Pick {
  type: TaskType;
  target: Target;
  fields?: Partial<CreepTask>;
}

export interface Condition {
  name: string;
  when: (x: PoolCtx) => boolean;
  /** Finds the task, or null (the next condition is tried). */
  find: (x: PoolCtx) => Pick | null;
}

type Target = _HasId & { pos: RoomPosition };

/**
 * The creep as finders see it: when predicting, a stand-in at the predicted position with the predicted
 * load (full or empty), so finders that look at position and free capacity work unchanged.
 */
function seen(x: PoolCtx): Creep {
  if (!x.virtual) return x.creep;
  const cap = x.creep.store.getCapacity(RESOURCE_ENERGY);
  const energy = x.carrying ? cap : 0;
  return {
    name: x.creep.name,
    pos: x.pos,
    room: x.room,
    memory: x.creep.memory,
    ticksToLive: x.creep.ticksToLive,
    store: { [RESOURCE_ENERGY]: energy, getCapacity: () => cap, getFreeCapacity: () => cap - energy },
  } as unknown as Creep;
}

const to = (type: TaskType, find: (x: PoolCtx, c: Creep) => Target | null) =>
  (x: PoolCtx): Pick | null => {
    const target = find(x, seen(x));
    return target ? { type, target } : null;
  };

/** Workers: dropped energy and tombstones only (ruins come with unclaimed structures, next). */
const looseNoRuins = (x: PoolCtx): Pick | null => {
  const t = findLoose(seen(x), false);
  return t ? { type: "amount" in t ? "pickup" : "take", target: t } : null;
};


const fill = to("deliver", (x, c) => claimFillTarget(c, undefined, x.virtual));
const isTower = (s: { structureType: string }) => s.structureType === STRUCTURE_TOWER;
const fillTower = to("deliver", (x, c) => claimFillTarget(c, isTower, x.virtual));
const barrierRepair = (critical: boolean) => (x: PoolCtx): Pick | null => {
  const r = findBarrierRepair(x.room, critical);
  return r ? { type: "repair", target: r.target, fields: { until: r.until } } : null;
};
const decayRepair = (below: number) => (x: PoolCtx): Pick | null => {
  const r = findDecayRepair(seen(x), below);
  return r ? { type: "repair", target: r.target, fields: { until: r.until } } : null;
};
const toControllerContainer = to("deliver", (_x, c) => findControllerContainer(c));
const stockpile = to("stockpile", (_x, c) => findStorage(c));
const emergencyDeliver = to("emergency_deliver", (_x, c) => findEmergencyDeliver(c));
const upgrade = to("upgrade_controller", (x) => (x.room.controller?.my ? x.room.controller : null));

/** End of life: under 200 ticks or 5% of a creep's lifetime (1500), whichever is lower. */
export const END_OF_LIFE = Math.min(200, Math.floor(0.05 * CREEP_LIFE_TIME));

/** Too little life left: recycle instead of gathering again. Pure. */
export function nearEndOfLife(ttl: number | undefined): boolean {
  return ttl !== undefined && ttl < END_OF_LIFE;
}

/** Closest own spawn of the creep's home room. */
function homeSpawn(x: PoolCtx): StructureSpawn | null {
  return x.pos.findClosestByRange(FIND_MY_SPAWNS) ?? x.room.find(FIND_MY_SPAWNS)[0] ?? null;
}

/** Harvest: a source with room (free tiles + 1) and a reserved tile; predicted: just the closest source. */
function harvestPick(x: PoolCtx): Pick | null {
  const c = seen(x);
  if (x.virtual) {
    const src = x.pos.findClosestByRange(FIND_SOURCES, { filter: (s) => s.energy > 0 && !isMined(s) });
    return src ? { type: "harvest", target: src } : null;
  }
  const src = findHarvestSpot(c);
  return src ? { type: "harvest", target: src, fields: harvestFields(c, src) } : null;
}

/**
 * Worker conditions, in order. Low creeps gather (until full), carrying creeps spend. An empty creep with
 * nothing to gather passes none and stays free.
 */
export const WORKER_CONDITIONS: Condition[] = [
  // End of life: an empty worker that can't finish another cycle recycles, however many already do.
  {
    name: "empty and near end of life",
    when: (x) => !x.carrying,
    find: (x) => {
      const spawn = homeSpawn(x);
      if (!spawn || !nearEndOfLife(x.creep.ticksToLive)) return null;
      return { type: "recycle_self", target: spawn };
    },
  },
  // Gather.
  { name: "closest dropped energy or tombstone", when: (x) => x.low && !x.virtual, find: looseNoRuins },
  { name: "closest ruin or unclaimed structure with energy", when: (x) => x.low && !x.virtual, find: to("take", (_x, c) => findLoot(c)) },
  { name: "harvesters below free tiles + 1", when: (x) => x.low, find: harvestPick },
  // Dismantling needs no energy and yields some: a gather task.
  { name: "closest storage or container with energy", when: (x) => x.low, find: to("take", (_x, c) => findStore(c)) },
  // Spend.
  { name: "damaged tower or spawn", when: (x) => x.carrying, find: to("repair", (x) => findCriticalRepair(x.room)) },
  { name: "spawn or tower below minimum", when: (x) => x.carrying, find: emergencyDeliver },
  { name: "tower not full during an attack", when: (x) => x.carrying && inDefense(x.room), find: fillTower },
  { name: "barrier about to be lost", when: (x) => x.carrying, find: barrierRepair(true) },
  { name: "road or container about to be lost", when: (x) => x.carrying, find: decayRepair(DECAY_CRITICAL_BELOW) },
  // Counts every creep with an upgrade_controller task, current or planned next (`planned` holds the next ones).
  // Off once the room has dedicated upgraders (role "upgrader").
  {
    name: "fewer than 2 upgraders",
    when: (x) => x.carrying && upgraders(x.room.name) === 0 && x.holding("upgrade_controller") + (x.virtual ? 0 : planned(x.room.name, "upgrade_controller")) < DEDICATED_UPGRADERS,
    find: upgrade,
  },
  { name: "spawn, tower or extension not full (towers at least 80%)", when: (x) => x.carrying, find: fill },
  { name: "construction site", when: (x) => x.carrying, find: to("build", (_x, c) => findSite(c, buildPriority)) },
  {
    name: "damaged non-decaying structure or barrier below target",
    when: (x) => x.carrying,
    find: (x) => {
      const s = findRepair(seen(x));
      return s ? { type: "repair", target: s } : barrierRepair(false)(x);
    },
  },
  {
    name: "worn road or container",
    when: (x) => x.carrying,
    find: decayRepair(DECAY_REPAIR_BELOW),
  },
  // Always upgrade, also at RCL 8. No stockpile rule: a worker would take from storage and put it back.
  { name: "upgrade", when: (x) => x.carrying, find: upgrade },
];

/** Conditions for a free hauler that carries energy. Empty haulers are matched to pickups by distance. */
export const HAULER_CONDITIONS: Condition[] = [
  { name: "spawn below minimum", when: (x) => x.carrying, find: to("emergency_deliver", (_x, c) => findEmergencyDeliver(c, "spawn")) },
  { name: "tower below minimum", when: (x) => x.carrying, find: to("emergency_deliver", (_x, c) => findEmergencyDeliver(c, "tower")) },
  { name: "spawn, extension or tower not full (towers at least 80%)", when: (x) => x.carrying, find: fill },
  { name: "controller container fits a full load, below RCL 8", when: (x) => x.carrying && (x.room.controller?.level ?? 0) < 8, find: toControllerContainer },
  { name: "stockpile", when: (x) => x.carrying, find: stockpile },

];

function pooled(room: Room, role: string): Creep[] {
  return Object.values(Game.creeps).filter(
    (c) => c.memory.role === role && c.memory.homeRoom === room.name && c.memory.currentTask?.type !== "recycle_self" && !c.spawning,
  );
}

/** Context for one free creep (real state). */
export function contextFor(creep: Creep): PoolCtx {
  const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
  const energy = creep.store[RESOURCE_ENERGY];
  return {
    room,
    creep,
    pos: creep.pos,
    carrying: energy > 0,
    low: energy < creep.store.getCapacity(RESOURCE_ENERGY) * LOW_SHARE,
    holding: (type) => holding(room.name, type),
    virtual: false,
  };
}

/** Predicted context after the creep's current task: at its target, empty after spending or full after gathering. */
function predictedContext(creep: Creep, then: "gather" | "spend", at: RoomPosition): PoolCtx {
  const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
  const spend = then === "spend";
  // Counts what others hold now plus what they already plan next, so caps like "fewer than 2 upgraders" hold across plans.
  const held = (type: TaskType) => holding(room.name, type) + planned(room.name, type);
  return { room, creep, pos: at, carrying: spend, low: !spend, holding: held, virtual: true };
}

function conditionsFor(creep: Creep): Condition[] | null {
  if (creep.memory.role === "worker") return WORKER_CONDITIONS;
  if (creep.memory.role === "hauler") return HAULER_CONDITIONS;
  return null;
}

/** First condition that passes and finds a task, with its name. */
function firstPick(x: PoolCtx, conditions: Condition[]): { name: string; pick: Pick } | null {
  for (const c of conditions) {
    if (!c.when(x)) continue;
    const pick = c.find(x);
    if (pick) return { name: c.name, pick };
  }
  return null;
}

/**
 * Predicts the creep's nextTask from its current task's `then` flag (gather or spend next), as if the
 * current task had just ended at its target. Haulers that will be empty get pickups from the pool instead.
 */
export function planNext(creep: Creep): void {
  setNext(creep, undefined);
  const cur = creep.memory.currentTask;
  const conditions = conditionsFor(creep);
  const then = cur ? TASKS[cur.type as TaskType]?.then : undefined;
  if (!cur || !conditions || !then || (creep.memory.role === "hauler" && then === "gather")) return;
  const target = cur.target ? Game.getObjectById(cur.target as Id<Target>) : null;
  const found = firstPick(predictedContext(creep, then, target?.pos ?? creep.pos), conditions);
  if (!found) return;
  setNext(creep, { type: found.pick.type, target: found.pick.target.id as string, since: Game.time, reason: found.name, ...found.pick.fields });
}

/** Gives the creep a task found by its pool, then plans its nextTask. */
function give(creep: Creep, name: string, pick: Pick): void {
  setTask(creep, pick.type, pick.target, { ...pick.fields, reason: name });
  planNext(creep);
}

/** Runs a free creep through `conditions`. Returns the name of the condition that assigned, or null. */
export function assignFrom(creep: Creep, conditions: Condition[]): string | null {
  const found = firstPick(contextFor(creep), conditions);
  if (!found) return null;
  give(creep, found.name, found.pick);
  return found.name;
}

/**
 * Promotes the creep's nextTask when its current task has ended, if it still holds: target there, the task
 * not already over for the real creep, and for harvest a source with room (then a tile is reserved).
 * Otherwise drops it. Returns true when promoted.
 */
export function promoteNext(creep: Creep): boolean {
  const next = creep.memory.nextTask;
  setNext(creep, undefined);
  if (!next) return false;
  const conditions = conditionsFor(creep) ?? [];
  const real = contextFor(creep);
  const at = conditions.findIndex((c) => c.name === next.reason);
  // Rules the lookahead skips (drops, tombstones, ruins) and that rank above the plan win now if they find something.
  for (const c of conditions.slice(0, Math.max(0, at))) {
    if (!c.when(real) || c.when({ ...real, virtual: true })) continue;
    const pick = c.find(real);
    if (pick) {
      give(creep, c.name, pick);
      return true;
    }
  }
  // The condition that planned it must still pass for the real creep now (e.g. still fewer than 2 upgraders).
  if (at >= 0 && !conditions[at].when(real)) return false;
  const target = next.target ? (Game.getObjectById(next.target as Id<Target>) as Target | null) : null;
  if (!target) return false;
  const def = TASKS[next.type as TaskType];
  if (!def || def.ended(creep, target, next)) return false;
  let fields: Partial<CreepTask> = { reason: next.reason, until: next.until };
  if (next.type === "harvest") {
    const src = target as Source;
    if (src.energy === 0 || isMined(src) || targeting(src.id) >= sourceSlots(src) + 1) return false;
    fields = { ...fields, ...harvestFields(creep, src) };
  }
  if (next.type === "upgrade_controller" && !(target as StructureController).my) return false;
  setTask(creep, next.type as TaskType, target, fields);
  planNext(creep);
  return true;
}

/** Assigns a free creep from its pool. Empty haulers wait for the pickup matching in `runPools`. */
export function assignFree(creep: Creep): string | null {
  if (creep.memory.role === "worker") return assignFrom(creep, WORKER_CONDITIONS);
  if (creep.memory.role === "hauler") return assignFrom(creep, HAULER_CONDITIONS);
  return null;
}

// ---- pools process ----

/** Hauler pickups: per free empty hauler, the closest loose energy worth the trip, else the closest store with a quarter load. */
function matchHaulers(free: Creep[]): void {
  const empty = free.filter((h) => h.store[RESOURCE_ENERGY] === 0);
  if (empty.length === 0) return;
  // Each free empty hauler first takes the closest loose energy worth the trip (anywhere in the room).
  for (const h of [...empty]) {
    const t = findLoose(h);
    if (!t) continue;
    empty.splice(empty.indexOf(h), 1);
    setTask(h, "amount" in t ? "pickup" : "take", t, { reason: "closest loose energy" });
    planNext(h);
  }
  // Then the closest container or storage holding a quarter load (not the controller container).
  for (const h of empty) {
    const box = findHaulSource(h);
    if (!box) continue;
    setTask(h, "take", box, { reason: "closest store with a quarter load" });
    planNext(h);
  }
}

/** The pools process: every free worker and hauler gets a task if a condition passes. */
export function runPools(): void {
  for (const room of roomsByImportance()) {
    if (!room.controller?.my) continue;
    if (!mayRun(isCriticalRoom(room.name))) {
      noteShed("rooms");
      continue;
    }
    for (const w of pooled(room, "worker")) if (!w.memory.currentTask) assignFree(w);
    const freeHaulers = pooled(room, "hauler").filter((h) => !h.memory.currentTask);
    for (const h of freeHaulers) if (h.store[RESOURCE_ENERGY] > 0) assignFree(h);
    matchHaulers(freeHaulers.filter((h) => !h.memory.currentTask));
  }
}
