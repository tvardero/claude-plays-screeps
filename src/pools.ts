/**
 * Free pools. A worker or hauler with no task is free. The pools process runs every free creep through
 * its pool's ordered conditions; the first condition that passes and finds a target assigns the task.
 * None pass: the creep is skipped and stays free (parks near the spawn). Conditions see the creep's
 * position and cargo and the room's state (`PoolCtx`).
 * Haulers: each pickup goes to the closest free empty hauler; carrying haulers run `HAULER_CONDITIONS`.
 * Miners are not pooled: their `mine` task never ends.
 * Emergencies erase one busy worker's task so the pool reassigns it at once.
 */
import { buildPriority } from "./construction/layout";
import { roomIndex, structures } from "./core/cache";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { claimFillTarget, controllerContainer, sourceContainer } from "./roles/logistics";
import {
  clearTask,
  findCriticalRepair,
  findDropped,
  findRemains,
  findHarvestSpot,
  findRepair,
  findSite,
  findStore,
  findWaitSpot,
  holding,
  isMined,
  setTask,
  sourceSlots,
  type TaskType,
} from "./tasks";

export type Share = "harvest" | "build" | "repair" | "upgrade";
export const SHARES: Share[] = ["harvest", "build", "repair", "upgrade"];

/** Room estimates are cached this many ticks. */
const DEMAND_TTL = 20;
/** Repair picked roads and containers up to this share of hits. */
const REPAIR_TO = 0.9;
/** Interrupt a worker to upgrade once the downgrade timer has lost this share with nobody upgrading. */
const DOWNGRADE_ALARM = 0.9;

export interface Demand {
  /** Harvest tiles (plus one spare each) at sources nobody statically mines. */
  harvestSlots: number;
  /** Haulers carry all the energy: workers fill spawn and extensions only when it starves. */
  haulersCover: boolean;
  buildRemaining: number;
  /** Hits missing on roads and containers below the repair threshold. */
  repairHits: number;
}

/** Desired workers per share: harvest tiles first, one upgrader, the rest by outstanding work. Pure. */
export function allocate(total: number, d: Demand): Record<Share, number> {
  const out: Record<Share, number> = { harvest: 0, build: 0, repair: 0, upgrade: 0 };
  if (total <= 0) return out;
  let left = total;
  const take = (s: Share, n: number) => {
    const k = Math.max(0, Math.min(left, n));
    out[s] += k;
    left -= k;
  };
  if (!d.haulersCover) take("harvest", Math.min(d.harvestSlots, total >= 2 ? total - 1 : total));
  take("upgrade", 1);
  if (left === 0) return out;
  const weights: Record<Share, number> = {
    harvest: 0,
    build: Math.min(4, d.buildRemaining / 3000),
    repair: Math.min(2, d.repairHits / 20000),
    upgrade: 0.5,
  };
  const sum = SHARES.reduce((s, k) => s + weights[k], 0);
  const exact = SHARES.map((s) => ({ s, x: (left * weights[s]) / sum }));
  for (const e of exact) take(e.s, Math.floor(e.x));
  exact.sort((a, b) => b.x - Math.floor(b.x) - (a.x - Math.floor(a.x)));
  for (const e of exact) if (left > 0 && e.x > 0) take(e.s, 1);
  if (left > 0) take("upgrade", left);
  return out;
}

/** What a condition sees for one free creep. */
export interface PoolCtx {
  room: Room;
  creep: Creep;
  /** Carries no energy. */
  empty: boolean;
  /** Carries some energy. */
  carrying: boolean;
  /** Carries under half its capacity: tops up before spending, outside emergencies. */
  low: boolean;
  /** Spawn plus extensions hold less than one spawn's worth: nothing bigger can be built. */
  starving: boolean;
  d: Demand;
  /** Workers of this room holding each task type now. */
  holding: (type: TaskType) => number;
  /** Desired workers per share. */
  want: Record<Share, number>;
}

export interface Condition {
  name: string;
  when: (x: PoolCtx) => boolean;
  /** Finds a target and assigns the task; false when there is none (the next condition is tried). */
  assign: (x: PoolCtx) => boolean;
}

const assignTo = (type: TaskType, find: (x: PoolCtx) => (_HasId & { pos: RoomPosition }) | null, extra?: (t: never) => object) =>
  (x: PoolCtx): boolean => {
    const t = find(x);
    if (!t) return false;
    setTask(x.creep, type, t, extra ? extra(t as never) : {});
    return true;
  };

const deliver = assignTo("deliver", (x) => claimFillTarget(x.creep));
const upgrade = assignTo("upgrade_controller", (x) => (x.room.controller?.my ? x.room.controller : null));
const build = assignTo("build", (x) => findSite(x.creep, buildPriority));
const stockController = assignTo("stock", (x) => {
  const box = controllerContainer(x.room);
  return box && box.store.getFreeCapacity(RESOURCE_ENERGY) > 0 ? box : null;
});
const builders = (x: PoolCtx) => x.holding("build");
const harvesters = (x: PoolCtx) => x.holding("harvest") + x.holding("wait");

/**
 * Worker conditions, in order. Emergencies spend any load; low creeps gather (until full); carrying
 * creeps spend. An empty creep with nothing to gather passes none and stays free.
 */
export const WORKER_CONDITIONS: Condition[] = [
  // Emergencies.
  { name: "spawn starving, nobody delivers", when: (x) => x.carrying && x.starving && x.holding("deliver") === 0, assign: deliver },
  { name: "nobody upgrades", when: (x) => x.carrying && x.holding("upgrade_controller") === 0, assign: upgrade },
  // Gather.
  { name: "dropped energy", when: (x) => x.low, assign: assignTo("pickup", (x) => findDropped(x.creep)) },
  { name: "tombstone or ruin with energy", when: (x) => x.low, assign: assignTo("take", (x) => findRemains(x.creep)) },
  { name: "free tile at a source", when: (x) => x.low, assign: assignTo("harvest", (x) => findHarvestSpot(x.creep)) },
  { name: "energy in storage or containers", when: (x) => x.low, assign: assignTo("take", (x) => findStore(x.creep)) },
  {
    name: "spare at a busy source",
    when: (x) => x.low && harvesters(x) < x.want.harvest,
    assign: assignTo("wait", (x) => findWaitSpot(x.creep)),
  },
  // Spend.
  {
    name: "damaged tower or spawn",
    when: (x) => x.carrying,
    assign: assignTo("repair", (x) => findCriticalRepair(x.room)),
  },
  { name: "spawn, extensions or towers need energy", when: (x) => x.carrying && (!x.d.haulersCover || x.starving), assign: deliver },
  { name: "fewer than 2 upgraders", when: (x) => x.carrying && x.holding("upgrade_controller") < 2, assign: upgrade },
  { name: "builders below share", when: (x) => x.carrying && builders(x) < x.want.build, assign: build },
  {
    name: "repairers below share",
    when: (x) => x.carrying && x.holding("repair") < x.want.repair,
    assign: assignTo("repair", (x) => findRepair(x.room), (s: Structure) => ({ until: Math.floor(s.hitsMax * REPAIR_TO) })),
  },
  { name: "controller container has room", when: (x) => x.carrying && x.holding("upgrade_controller") >= x.want.upgrade, assign: stockController },
  { name: "any construction", when: (x) => x.carrying, assign: build },
  { name: "upgrade", when: (x) => x.carrying, assign: upgrade },
];

/** Conditions for a free hauler that carries energy. Empty haulers are matched to pickups by distance. */
export const HAULER_CONDITIONS: Condition[] = [
  { name: "spawn, extensions or towers need energy", when: (x) => x.carrying, assign: deliver },
  { name: "controller container has room", when: (x) => x.carrying, assign: stockController },
  {
    name: "storage has room",
    when: (x) => x.carrying,
    assign: assignTo("stock", (x) => (x.room.storage && x.room.storage.store.getFreeCapacity(RESOURCE_ENERGY) > 0 ? x.room.storage : null)),
  },
];

// ---- room state ----

const demandCache: Record<string, { time: number; d: Demand }> = {};

function pooled(room: Room, role: string): Creep[] {
  return Object.values(Game.creeps).filter(
    (c) => c.memory.role === role && c.memory.homeRoom === room.name && c.memory.task?.type !== "recycle_self" && !c.spawning,
  );
}

function demand(room: Room): Demand {
  const hit = demandCache[room.name];
  if (hit && Game.time - hit.time < DEMAND_TTL) return hit.d;
  const staticMining = isEnabled(room, "staticMining");
  let harvestSlots = 0;
  let covered = pooled(room, "hauler").length > 0;
  for (const s of room.find(FIND_SOURCES)) {
    if (!(staticMining && isMined(s))) {
      covered = false;
      harvestSlots += sourceSlots(s) + 1;
    }
  }
  const d: Demand = {
    harvestSlots,
    haulersCover: covered,
    buildRemaining: roomIndex(room).sites.reduce((sum, s) => sum + s.progressTotal - s.progress, 0),
    repairHits: [...structures(room, STRUCTURE_ROAD), ...structures(room, STRUCTURE_CONTAINER)]
      .filter((s) => s.hits < s.hitsMax * 0.6)
      .reduce((sum, s) => sum + s.hitsMax - s.hits, 0),
  };
  demandCache[room.name] = { time: Game.time, d };
  return d;
}

function starving(room: Room): boolean {
  return room.energyAvailable < Math.min(SPAWN_ENERGY_CAPACITY, room.energyCapacityAvailable);
}

const wantCache: Record<string, { time: number; want: Record<Share, number> }> = {};
function wanted(room: Room, d: Demand): Record<Share, number> {
  const hit = wantCache[room.name];
  if (hit && hit.time === Game.time) return hit.want;
  return (wantCache[room.name] = { time: Game.time, want: allocate(pooled(room, "worker").length, d) }).want;
}

/** Context for one free creep. */
export function contextFor(creep: Creep): PoolCtx {
  const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
  const d = demand(room);
  const energy = creep.store[RESOURCE_ENERGY];
  return {
    room,
    creep,
    empty: energy === 0,
    carrying: energy > 0,
    low: energy < creep.store.getCapacity(RESOURCE_ENERGY) / 2,
    starving: starving(room),
    d,
    holding: (type) => holding(room.name, type),
    want: wanted(room, d),
  };
}

/** Runs a free creep through `conditions`. Returns the name of the condition that assigned, or null. */
export function assignFrom(creep: Creep, conditions: Condition[]): string | null {
  const x = contextFor(creep);
  for (const c of conditions) {
    if (c.when(x) && c.assign(x)) return c.name;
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
      empty.splice(empty.indexOf(h), 1);
      setTask(h, p.type, p.target);
      left -= h.store.getFreeCapacity(RESOURCE_ENERGY);
    }
  }
}

/**
 * Emergency: nobody upgrades and the downgrade timer has run down past the alarm, or the spawn starves
 * with nobody delivering and no harvest going on. If no free worker can take it, erase the task of the
 * fullest busy worker (not one already doing the urgent thing); the pool reassigns it right away.
 */
function emergencies(room: Room, workers: Creep[]): void {
  const ctrl = room.controller!;
  const urgent: TaskType[] = [];
  if (holding(room.name, "upgrade_controller") === 0 && ctrl.ticksToDowngrade < CONTROLLER_DOWNGRADE[ctrl.level] * DOWNGRADE_ALARM) {
    urgent.push("upgrade_controller");
  }
  if (!demand(room).haulersCover && starving(room) && holding(room.name, "deliver") === 0 && holding(room.name, "harvest") === 0) {
    urgent.push("deliver");
  }
  for (const type of urgent) {
    if (workers.some((w) => !w.memory.task && w.store[RESOURCE_ENERGY] > 0)) continue;
    const victim = workers
      .filter((w) => w.memory.task && w.memory.task.type !== type && w.store[RESOURCE_ENERGY] > 0)
      .sort((a, b) => b.store[RESOURCE_ENERGY] - a.store[RESOURCE_ENERGY])[0];
    if (!victim) continue;
    log.info("pools", `${room.name}: emergency ${type}, ${victim.name} interrupted (${victim.memory.task!.type})`);
    clearTask(victim);
  }
}

/** The pools process: emergencies, then every free worker and hauler gets a task if a condition passes. */
export function runPools(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const workers = pooled(room, "worker");
    emergencies(room, workers);
    for (const w of workers) if (!w.memory.task) assignFree(w);
    const freeHaulers = pooled(room, "hauler").filter((h) => !h.memory.task);
    for (const h of freeHaulers) if (h.store[RESOURCE_ENERGY] > 0) assignFree(h);
    matchHaulers(room, freeHaulers.filter((h) => !h.memory.task));
  }
}
