/**
 * Free pools. A worker or hauler with no task is free. The pools process runs every free creep through
 * its pool's ordered conditions; the first condition that passes and finds a target assigns the task.
 * None pass: the creep is skipped and stays free (parks near the spawn). Conditions see the creep's
 * position and cargo and the room's state (`PoolCtx`). Tasks are never interrupted from outside.
 * Haulers: each pickup goes to the closest free empty hauler; carrying haulers run `HAULER_CONDITIONS`.
 * Miners are not pooled: their `infinite_mine` task never ends.
 */
import { buildPriority } from "./construction/layout";
import { claimFillTarget, sourceContainer } from "./roles/logistics";
import {
  findCriticalRepair,
  findDecayRepair,
  findDropped,
  findEmergencyDeliver,
  findHarvestSpot,
  harvestFields,
  findRemains,
  findRepair,
  findSite,
  findControllerContainer,
  findStorage,
  findStore,
  holding,
  setTask,
  worthGoing,
  type TaskType,
} from "./tasks";

/** A free creep carrying under this share of its capacity gathers; at or above it, it spends. */
export const LOW_SHARE = 0.25;

/** What a condition sees for one free creep. */
export interface PoolCtx {
  room: Room;
  creep: Creep;
  /** Carries some energy. */
  carrying: boolean;
  /** Carries under `LOW_SHARE` of its capacity: gathers (tops up) before spending. */
  low: boolean;
  /** Workers of this room holding each task type now. */
  holding: (type: TaskType) => number;
}

export interface Condition {
  name: string;
  when: (x: PoolCtx) => boolean;
  /** Finds a target and assigns the task; false when there is none (the next condition is tried). */
  assign: (x: PoolCtx) => boolean;
}

type Target = _HasId & { pos: RoomPosition };

const assignTo = (type: TaskType, find: (x: PoolCtx) => Target | null) =>
  (x: PoolCtx): boolean => {
    const t = find(x);
    if (!t) return false;
    setTask(x.creep, type, t);
    return true;
  };

const fill = assignTo("deliver", (x) => claimFillTarget(x.creep));
const toControllerContainer = assignTo("deliver", (x) => findControllerContainer(x.creep));
const stockpile = assignTo("stockpile", (x) => findStorage(x.creep));
const emergencyDeliver = assignTo("emergency_deliver", (x) => findEmergencyDeliver(x.creep));
const upgrade = assignTo("upgrade_controller", (x) => (x.room.controller?.my ? x.room.controller : null));

/** Ticks a gather-and-spend cycle needs on top of the walk back to the spawn. */
export const CYCLE_TICKS = 60;

/** Too little life left to gather and spend a load, then still walk to the spawn. Pure. */
export function nearEndOfLife(ttl: number | undefined, toSpawn: number): boolean {
  return ttl !== undefined && ttl < 2 * toSpawn + CYCLE_TICKS;
}

/** Closest own spawn of the creep's home room. */
function homeSpawn(x: PoolCtx): StructureSpawn | null {
  return x.creep.pos.findClosestByRange(FIND_MY_SPAWNS) ?? x.room.find(FIND_MY_SPAWNS)[0] ?? null;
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
    assign: (x) => {
      const spawn = homeSpawn(x);
      if (!spawn || !nearEndOfLife(x.creep.ticksToLive, x.creep.pos.getRangeTo(spawn))) return false;
      setTask(x.creep, "recycle_self", spawn);
      return true;
    },
  },
  // Gather.
  { name: "dropped energy", when: (x) => x.low, assign: assignTo("pickup", (x) => findDropped(x.creep)) },
  { name: "tombstone or ruin with energy", when: (x) => x.low, assign: assignTo("take", (x) => findRemains(x.creep)) },
  {
    name: "harvesters below free tiles + 1",
    when: (x) => x.low,
    assign: (x) => {
      const src = findHarvestSpot(x.creep);
      if (!src) return false;
      setTask(x.creep, "harvest", src, harvestFields(x.creep, src));
      return true;
    },
  },
  { name: "closest storage or container with energy", when: (x) => x.low, assign: assignTo("take", (x) => findStore(x.creep)) },
  // Spend.
  { name: "damaged tower or spawn", when: (x) => x.carrying, assign: assignTo("repair", (x) => findCriticalRepair(x.room)) },
  { name: "spawn or tower below minimum", when: (x) => x.carrying, assign: emergencyDeliver },
  { name: "fewer than 2 upgraders", when: (x) => x.carrying && x.holding("upgrade_controller") < 2, assign: upgrade },
  { name: "spawn, tower or extension not full", when: (x) => x.carrying, assign: fill },
  { name: "construction site", when: (x) => x.carrying, assign: assignTo("build", (x) => findSite(x.creep, buildPriority)) },
  { name: "damaged non-decaying structure", when: (x) => x.carrying, assign: assignTo("repair", (x) => findRepair(x.creep)) },
  {
    name: "worn road, container or rampart",
    when: (x) => x.carrying,
    assign: (x) => {
      const r = findDecayRepair(x.creep);
      if (!r) return false;
      setTask(x.creep, "repair", r.target, { until: r.until });
      return true;
    },
  },
  // At max RCL the controller takes only 15 energy per tick: the rest is stockpiled.
  { name: "upgrade", when: (x) => x.carrying && (x.room.controller?.level ?? 0) < 8, assign: upgrade },
  { name: "stockpile", when: (x) => x.carrying, assign: stockpile },
];

/** Conditions for a free hauler that carries energy. Empty haulers are matched to pickups by distance. */
export const HAULER_CONDITIONS: Condition[] = [
  { name: "spawn or tower below minimum", when: (x) => x.carrying, assign: emergencyDeliver },
  { name: "spawn, tower or extension not full", when: (x) => x.carrying, assign: fill },
  { name: "controller container has room", when: (x) => x.carrying, assign: toControllerContainer },
  { name: "stockpile", when: (x) => x.carrying, assign: stockpile },
];

function pooled(room: Room, role: string): Creep[] {
  return Object.values(Game.creeps).filter(
    (c) => c.memory.role === role && c.memory.homeRoom === room.name && c.memory.task?.type !== "recycle_self" && !c.spawning,
  );
}

/** Context for one free creep. */
export function contextFor(creep: Creep): PoolCtx {
  const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
  const energy = creep.store[RESOURCE_ENERGY];
  return {
    room,
    creep,
    carrying: energy > 0,
    low: energy < creep.store.getCapacity(RESOURCE_ENERGY) * LOW_SHARE,
    holding: (type) => holding(room.name, type),
  };
}

/** Runs a free creep through `conditions`. Returns the name of the condition that assigned, or null. */
export function assignFrom(creep: Creep, conditions: Condition[]): string | null {
  const x = contextFor(creep);
  for (const c of conditions) {
    if (c.when(x) && c.assign(x)) {
      creep.memory.task!.reason = c.name;
      return c.name;
    }
  }
  return null;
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
  const busy = pooled(room, "hauler").filter((h) => h.memory.task);
  for (const p of pickups) {
    let left = p.amount - busy.filter((h) => h.memory.task!.target === p.target.id).reduce((s, h) => s + h.store.getFreeCapacity(), 0);
    while (left >= 50 && empty.length > 0) {
      const h = p.target.pos.findClosestByRange(empty) ?? empty[0];
      // Drops, tombstones and ruins decay: skip if too little is left when the closest hauler arrives.
      if (decays(p.target) && !worthGoing(h, p.target)) break;
      empty.splice(empty.indexOf(h), 1);
      setTask(h, p.type, p.target, { reason: "hauler pickup" });
      left -= h.store.getFreeCapacity(RESOURCE_ENERGY);
    }
  }
}

/** The pools process: every free worker and hauler gets a task if a condition passes. */
export function runPools(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    for (const w of pooled(room, "worker")) if (!w.memory.task) assignFree(w);
    const freeHaulers = pooled(room, "hauler").filter((h) => !h.memory.task);
    for (const h of freeHaulers) if (h.store[RESOURCE_ENERGY] > 0) assignFree(h);
    matchHaulers(room, freeHaulers.filter((h) => !h.memory.task));
  }
}
