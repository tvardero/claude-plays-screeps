/**
 * Free pools. A worker or hauler with no task is free. The pools process runs every free creep through
 * its pool's ordered conditions; the first condition that passes and finds a target assigns the task.
 * None pass: the creep is skipped and stays free (parks near the spawn). Conditions see the creep's
 * position and cargo and the room's state (`PoolCtx`). Tasks are never interrupted from outside.
 * Haulers: each pickup goes to the closest free empty hauler; carrying haulers run `HAULER_CONDITIONS`.
 * Miners are not pooled: their `infinite_mine` task never ends.
 */
import { wallsToDismantle } from "./construction";
import { buildPriority } from "./construction/layout";
import { isCriticalRoom, mayRun, noteShed, roomsByImportance } from "./core/budget";
import { claimFillTarget, sourceContainer } from "./roles/logistics";
import { towersUnderAttack } from "./defense";
import {
  findBarrierRepair,
  findCriticalRepair,
  findDecayRepair,
  findDropped,
  findEmergencyDeliver,
  findHarvestSpot,
  harvestFields,
  isMined,
  sourceSlots,
  targeting,
  TASKS,
  findRemains,
  findRepair,
  findSite,
  findControllerContainer,
  findStorage,
  findStore,
  holding,
  planned,
  setNext,
  setTask,
  worthGoing,
  type TaskType,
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

const fill = to("deliver", (x, c) => claimFillTarget(c, undefined, x.virtual));
const isTower = (s: { structureType: string }) => s.structureType === STRUCTURE_TOWER;
const fillTower = to("deliver", (x, c) => claimFillTarget(c, isTower, x.virtual));
const barrierRepair = (critical: boolean) => (x: PoolCtx): Pick | null => {
  const r = findBarrierRepair(x.room, critical);
  return r ? { type: "repair", target: r.target, fields: { until: r.until } } : null;
};
const toControllerContainer = to("deliver", (_x, c) => findControllerContainer(c));
const stockpile = to("stockpile", (_x, c) => findStorage(c));
const emergencyDeliver = to("emergency_deliver", (_x, c) => findEmergencyDeliver(c));
const upgrade = to("upgrade_controller", (x) => (x.room.controller?.my ? x.room.controller : null));

/** Ticks a gather-and-spend cycle needs on top of the walk back to the spawn. */
export const CYCLE_TICKS = 60;

/** Too little life left to gather and spend a load, then still walk to the spawn. Pure. */
export function nearEndOfLife(ttl: number | undefined, toSpawn: number): boolean {
  return ttl !== undefined && ttl < 2 * toSpawn + CYCLE_TICKS;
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
      if (!spawn || !nearEndOfLife(x.creep.ticksToLive, x.pos.getRangeTo(spawn))) return null;
      return { type: "recycle_self", target: spawn };
    },
  },
  // Gather.
  { name: "dropped energy", when: (x) => x.low && !x.virtual, find: to("pickup", (_x, c) => findDropped(c)) },
  { name: "tombstone or ruin with energy", when: (x) => x.low && !x.virtual, find: to("take", (_x, c) => findRemains(c)) },
  { name: "harvesters below free tiles + 1", when: (x) => x.low, find: harvestPick },
  { name: "closest storage or container with energy", when: (x) => x.low, find: to("take", (_x, c) => findStore(c)) },
  // Spend.
  { name: "damaged tower or spawn", when: (x) => x.carrying, find: to("repair", (x) => findCriticalRepair(x.room)) },
  { name: "spawn or tower below minimum", when: (x) => x.carrying, find: emergencyDeliver },
  { name: "tower not full during an attack", when: (x) => x.carrying && towersUnderAttack(x.room), find: fillTower },
  { name: "barrier about to be lost", when: (x) => x.carrying, find: barrierRepair(true) },
  { name: "fewer than 2 upgraders", when: (x) => x.carrying && x.holding("upgrade_controller") < 2, find: upgrade },
  { name: "spawn, tower or extension not full", when: (x) => x.carrying, find: fill },
  { name: "construction site", when: (x) => x.carrying, find: to("build", (_x, c) => findSite(c, buildPriority)) },
  { name: "damaged non-decaying structure", when: (x) => x.carrying, find: to("repair", (_x, c) => findRepair(c)) },
  {
    name: "worn road or container",
    when: (x) => x.carrying,
    find: (x) => {
      const r = findDecayRepair(seen(x));
      return r ? { type: "repair", target: r.target, fields: { until: r.until } } : null;
    },
  },
  { name: "barrier below target", when: (x) => x.carrying, find: barrierRepair(false) },
  {
    name: "unneeded leftover wall",
    when: (x) => x.carrying,
    find: to("dismantle", (_x, c) => c.pos.findClosestByRange(wallsToDismantle(c.room).filter((w) => targeting(w.id) === 0))),
  },
  // At max RCL the controller takes only 15 energy per tick: the rest is stockpiled.
  { name: "upgrade", when: (x) => x.carrying && (x.room.controller?.level ?? 0) < 8, find: upgrade },
  { name: "stockpile", when: (x) => x.carrying, find: stockpile },
];

/** Conditions for a free hauler that carries energy. Empty haulers are matched to pickups by distance. */
export const HAULER_CONDITIONS: Condition[] = [
  { name: "spawn or tower below minimum", when: (x) => x.carrying, find: emergencyDeliver },
  { name: "tower not full during an attack", when: (x) => x.carrying && towersUnderAttack(x.room), find: fillTower },
  { name: "spawn, tower or extension not full", when: (x) => x.carrying, find: fill },
  { name: "controller container has room, below RCL 8", when: (x) => x.carrying && (x.room.controller?.level ?? 0) < 8, find: toControllerContainer },
  { name: "stockpile", when: (x) => x.carrying, find: stockpile },
  // Nowhere to deposit: drop it where builders, then upgraders, will pick it up.
  {
    name: "nowhere to deposit: drop near a site or the controller",
    when: (x) => x.carrying,
    find: to("drop_off", (x, c) => findSite(c, buildPriority) ?? (x.room.controller?.my ? x.room.controller : null)),
  },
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

/** Pickups for haulers (tombstones and ruins, spills near sources, source containers), biggest first, net of haulers already going. */
function matchHaulers(room: Room, free: Creep[]): void {
  const empty = free.filter((h) => h.store[RESOURCE_ENERGY] === 0);
  if (empty.length === 0) return;
  const pickups: { type: TaskType; target: Resource | StructureContainer | Tombstone | Ruin; amount: number }[] = [];
  const remains = (r: Tombstone | Ruin) => r.store[RESOURCE_ENERGY] >= 50;
  type Decaying = Resource | Tombstone | Ruin;
  const decays = (t: unknown): t is Decaying => "amount" in (t as object) || "ticksToDecay" in (t as object);
  for (const r of [...room.find(FIND_TOMBSTONES, { filter: remains }), ...room.find(FIND_RUINS, { filter: remains })]) {
    pickups.push({ type: "take", target: r, amount: r.store[RESOURCE_ENERGY] });
  }
  for (const s of room.find(FIND_SOURCES)) {
    for (const r of s.pos.findInRange(FIND_DROPPED_RESOURCES, 2)) {
      if (r.resourceType === RESOURCE_ENERGY && r.amount >= 50) pickups.push({ type: "pickup", target: r, amount: r.amount });
    }
    const box = sourceContainer(s);
    if (box && box.store[RESOURCE_ENERGY] >= 100) pickups.push({ type: "take", target: box, amount: box.store[RESOURCE_ENERGY] });
  }
  pickups.sort((a, b) => b.amount - a.amount);
  const busy = pooled(room, "hauler").filter((h) => h.memory.currentTask);
  for (const p of pickups) {
    let left = p.amount - busy.filter((h) => h.memory.currentTask!.target === p.target.id).reduce((s, h) => s + h.store.getFreeCapacity(), 0);
    while (left >= 50 && empty.length > 0) {
      const h = p.target.pos.findClosestByRange(empty) ?? empty[0];
      // Drops, tombstones and ruins decay: skip if too little is left when the closest hauler arrives.
      if (decays(p.target) && !worthGoing(h, p.target)) break;
      empty.splice(empty.indexOf(h), 1);
      setTask(h, p.type, p.target, { reason: "hauler pickup" });
      planNext(h);
      left -= h.store.getFreeCapacity(RESOURCE_ENERGY);
    }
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
    matchHaulers(room, freeHaulers.filter((h) => !h.memory.currentTask));
  }
}
