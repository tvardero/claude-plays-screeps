/**
 * Free pools and their rules. A creep without a task is free. Each free creep runs an ordered rule list;
 * the first rule whose condition passes and that finds a task assigns that single task. The creep then
 * acts only on its task and returns to the pool when the task is done or interrupted (target gone, or
 * emergency preemption). Rules see what the creep carries: empty creeps get gather tasks, carrying
 * creeps get spend tasks, so a trip is gather task then spend task, with no switching mid-task.
 * Shares (`allocate`) are counted by the task types creeps hold right now.
 * Haulers have their own pool: each pickup goes to the closest free empty hauler.
 */
import { roomIndex, structures } from "./core/cache";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { sourceContainer } from "./roles/logistics";
import {
  isMined,
  pickBuild,
  pickDeliver,
  pickGather,
  pickHarvest,
  pickRepair,
  pickStock,
  pickStore,
  pickUpgrade,
  sourceSlots,
  startTask,
  type TaskPick,
} from "./tasks";

export type Job = "deliver" | "build" | "repair" | "upgrade";
export const JOBS: Job[] = ["deliver", "build", "repair", "upgrade"];

/** Work estimates are cached this many ticks. */
const DEMAND_TTL = 20;

export interface Demand {
  /** Workers needed to harvest and carry energy from sources nobody statically mines. */
  harvestSlots: number;
  /** Energy missing in spawn, extensions and towers. */
  fillMissing: number;
  /** True when haulers carry all the energy, so workers only fill as a backup. */
  haulersCover: boolean;
  buildRemaining: number;
  /** Hits missing on roads and containers below the repair threshold. */
  repairHits: number;
  controllerAtRisk: boolean;
}

/** Desired workers per job. Pure. */
export function allocate(total: number, d: Demand): Record<Job, number> {
  const out: Record<Job, number> = { deliver: 0, build: 0, repair: 0, upgrade: 0 };
  if (total <= 0) return out;
  let left = total;
  const take = (job: Job, n: number) => {
    const k = Math.max(0, Math.min(left, n));
    out[job] += k;
    left -= k;
  };

  // Income first: without haulers, the room starves unless workers harvest (capped by source tiles).
  if (!d.haulersCover) take("deliver", Math.min(d.harvestSlots, total >= 2 || d.controllerAtRisk ? total - 1 : total));
  // Then the guaranteed upgrader.
  if (total >= 2 || d.controllerAtRisk) take("upgrade", 1);
  if (left === 0) return out;

  // Split the rest by the ratio of outstanding work (weights in rough worker-equivalents).
  const weights: Record<Job, number> = {
    deliver: d.haulersCover ? Math.min(1, d.fillMissing / 1000) : 0,
    build: Math.min(4, d.buildRemaining / 3000),
    repair: Math.min(2, d.repairHits / 20000),
    upgrade: 0.5, // the energy sink: absorbs whatever is left
  };
  const sum = JOBS.reduce((s, j) => s + weights[j], 0);
  const shares = JOBS.map((j) => ({ j, exact: (left * weights[j]) / sum }));
  for (const s of shares) take(s.j, Math.floor(s.exact));
  // Largest remainder for the rest.
  shares.sort((a, b) => b.exact - Math.floor(b.exact) - (a.exact - Math.floor(a.exact)));
  for (const s of shares) if (left > 0 && s.exact > 0) take(s.j, 1);
  if (left > 0) take("upgrade", left);
  return out;
}

/** Which share a task type counts toward. Gathering from stores counts toward none. */
export const SHARE_OF: Record<string, Job | undefined> = {
  harvest: "deliver",
  wait: "deliver",
  deliver: "deliver",
  stock: "deliver",
  build: "build",
  repair: "repair",
  upgrade: "upgrade",
};

const demandCache: Record<string, { time: number; demand: Demand }> = {};

function creepsOf(room: Room, role: string): Creep[] {
  return Object.values(Game.creeps).filter(
    (c) => c.memory.role === role && c.memory.homeRoom === room.name && !c.memory.recycle && !c.spawning,
  );
}

function demand(room: Room): Demand {
  const hit = demandCache[room.name];
  if (hit && Game.time - hit.time < DEMAND_TTL) return hit.demand;
  const staticMining = isEnabled(room, "staticMining");
  const haulers = creepsOf(room, "hauler").length;
  let harvestSlots = 0;
  let covered = haulers > 0;
  for (const s of room.find(FIND_SOURCES)) {
    if (!(staticMining && isMined(s))) {
      covered = false;
      harvestSlots += sourceSlots(s) + 1; // + 1 spare waiting nearby
    }
  }
  const towers = structures<StructureTower>(room, STRUCTURE_TOWER);
  const fillMissing =
    room.energyCapacityAvailable -
    room.energyAvailable +
    towers.reduce((sum, t) => sum + t.store.getFreeCapacity(RESOURCE_ENERGY), 0);
  const buildRemaining = roomIndex(room).sites.reduce((sum, s) => sum + s.progressTotal - s.progress, 0);
  const repairHits = [...structures(room, STRUCTURE_ROAD), ...structures(room, STRUCTURE_CONTAINER)]
    .filter((s) => s.hits < s.hitsMax * 0.6)
    .reduce((sum, s) => sum + s.hitsMax - s.hits, 0);
  const ctrl = room.controller;
  const controllerAtRisk = !!ctrl && ctrl.ticksToDowngrade < CONTROLLER_DOWNGRADE[ctrl.level] / 2;
  const d: Demand = { harvestSlots, fillMissing, haulersCover: covered, buildRemaining, repairHits, controllerAtRisk };
  demandCache[room.name] = { time: Game.time, demand: d };
  return d;
}

/** Per-tick share counts of busy workers per room (updated as workers are dispatched or released). */
const busy: Record<string, { time: number; have: Record<Job, number>; total: number }> = {};

function shareCounts(room: Room): { time: number; have: Record<Job, number>; total: number } {
  const hit = busy[room.name];
  if (hit && hit.time === Game.time) return hit;
  const have: Record<Job, number> = { deliver: 0, build: 0, repair: 0, upgrade: 0 };
  const workers = creepsOf(room, "worker");
  for (const c of workers) {
    const share = c.memory.task ? SHARE_OF[c.memory.task.type] : undefined;
    if (share) have[share]++;
  }
  return (busy[room.name] = { time: Game.time, have, total: workers.length });
}

/** What a rule sees when it decides for one free worker. */
export interface RuleCtx {
  room: Room;
  d: Demand;
  /** Busy workers per share, counted by their current task type. */
  have: Record<Job, number>;
  /** Desired workers per share (`allocate`). */
  want: Record<Job, number>;
  total: number;
  /** The free creep carries some energy. */
  carrying: boolean;
  /** The free creep is full. Only full creeps spend (outside emergencies); partly full ones top up first. */
  full: boolean;
  starving: boolean;
}

type Picker = (c: Creep) => TaskPick | null;

export interface Rule {
  name: string;
  when: (x: RuleCtx) => boolean;
  pick: Picker;
}

const gatherAny: Picker = (c) => pickGather(c, false);
const gatherForUpgrade: Picker = (c) => pickGather(c, true);

/**
 * Worker rules, in order. Full workers spend, empty or partly full workers gather (top up first); only the
 * emergency rules spend a partial load. The first rule whose condition passes and whose picker finds a task
 * assigns it. If none pass, the worker idles.
 */
export const RULES: Rule[] = [
  // Emergencies: spend whatever is carried.
  { name: "spawn starving, nobody delivers", when: (x) => x.carrying && x.starving && x.have.deliver === 0, pick: pickDeliver },
  { name: "controller at risk", when: (x) => x.carrying && x.d.controllerAtRisk && x.have.upgrade === 0, pick: pickUpgrade },
  // Full: spend.
  { name: "no creep upgrades", when: (x) => x.full && x.total >= 2 && x.have.upgrade === 0, pick: pickUpgrade },
  { name: "spawn or extensions need energy", when: (x) => x.full, pick: pickDeliver },
  { name: "builders below share", when: (x) => x.full && x.have.build < x.want.build, pick: pickBuild },
  { name: "repairers below share", when: (x) => x.full && x.have.repair < x.want.repair, pick: pickRepair },
  { name: "controller container has room", when: (x) => x.full && x.have.upgrade >= x.want.upgrade, pick: pickStock },
  { name: "full, upgrade", when: (x) => x.full, pick: pickUpgrade },
  // Empty or partly full: gather until full.
  { name: "harvesters below share", when: (x) => !x.d.haulersCover && x.have.deliver < x.want.deliver, pick: pickHarvest },
  { name: "no creep upgrades, gather near controller", when: (x) => x.have.upgrade === 0, pick: gatherForUpgrade },
  { name: "gather", when: () => true, pick: gatherAny },
  // Partly full and nothing to gather: spend what is there.
  { name: "nothing to gather, deliver", when: (x) => x.carrying, pick: pickDeliver },
  { name: "nothing to gather, build", when: (x) => x.carrying, pick: pickBuild },
  { name: "nothing to gather, upgrade", when: (x) => x.carrying, pick: pickUpgrade },
];

/** Hauler rules for carrying haulers; empty haulers are matched to pickups by `dispatchHaulers`. */
export const HAULER_RULES: Rule[] = [
  { name: "fill spawn, extensions, towers", when: () => true, pick: pickDeliver },
  { name: "stock controller container", when: () => true, pick: pickStock },
  { name: "store", when: () => true, pick: pickStore },
];

function starving(room: Room): boolean {
  return room.energyAvailable < Math.min(SPAWN_ENERGY_CAPACITY, room.energyCapacityAvailable);
}

/** Runs `rules` for a free creep. Returns the rule name used, or null when the creep idles. */
export function dispatch(creep: Creep, rules: Rule[] = RULES): string | null {
  const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
  const d = demand(room);
  const counts = shareCounts(room);
  const x: RuleCtx = {
    room,
    d,
    have: counts.have,
    want: allocate(counts.total, d),
    total: counts.total,
    carrying: creep.store[RESOURCE_ENERGY] > 0,
    full: creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0,
    starving: starving(room),
  };
  for (const rule of rules) {
    if (!rule.when(x)) continue;
    if (!startTask(creep, [rule.pick])) continue;
    const share = SHARE_OF[creep.memory.task!.type];
    if (share && creep.memory.role === "worker") counts.have[share]++;
    return rule.name;
  }
  return null;
}

/** Puts a creep back into its free pool. */
export function release(creep: Creep): void {
  const t = creep.memory.task;
  const counts = busy[creep.memory.homeRoom];
  const share = t ? SHARE_OF[t.type] : undefined;
  if (share && counts && counts.time === Game.time && creep.memory.role === "worker") counts.have[share]--;
  delete creep.memory.task;
}

/** Energy already promised to haulers per pickup target this tick. */
function incoming(targetId: string, haulers: Creep[]): number {
  return haulers
    .filter((h) => h.memory.task?.id === targetId)
    .reduce((sum, h) => sum + h.store.getFreeCapacity(RESOURCE_ENERGY), 0);
}

/**
 * Hauler pool: pickups (spills near sources, source containers) by amount; each goes to the closest free
 * empty hauler, as long as energy is left after what busy haulers will take.
 */
function dispatchHaulers(room: Room): void {
  const haulers = creepsOf(room, "hauler");
  const free = haulers.filter((h) => !h.memory.task || h.memory.task.type === "idle");
  if (free.length === 0) return;
  for (const h of free.filter((c) => c.store[RESOURCE_ENERGY] > 0)) {
    delete h.memory.task;
    dispatch(h, HAULER_RULES);
  }
  const empty = free.filter((h) => h.store[RESOURCE_ENERGY] === 0);
  if (empty.length === 0) return;
  type Pickup = { pick: TaskPick; amount: number };
  const pickups: Pickup[] = [];
  for (const s of room.find(FIND_SOURCES)) {
    for (const r of s.pos.findInRange(FIND_DROPPED_RESOURCES, 2)) {
      if (r.resourceType === RESOURCE_ENERGY && r.amount >= 50) pickups.push({ pick: { type: "pickup", target: r }, amount: r.amount });
    }
    const box = sourceContainer(s);
    if (box && box.store[RESOURCE_ENERGY] >= 100) pickups.push({ pick: { type: "take", target: box }, amount: box.store[RESOURCE_ENERGY] });
  }
  pickups.sort((a, b) => b.amount - a.amount);
  for (const p of pickups) {
    let left = p.amount - incoming(p.pick.target.id as string, haulers);
    while (left >= 50 && empty.length > 0) {
      const h = p.pick.target.pos.findClosestByRange(empty)!;
      empty.splice(empty.indexOf(h), 1);
      delete h.memory.task;
      if (!startTask(h, [() => p.pick])) continue;
      left -= h.store.getFreeCapacity(RESOURCE_ENERGY);
    }
  }
}

/** Hauler pool dispatch, and emergency preemption of one busy worker when the room cannot wait. */
export function runJobs(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    dispatchHaulers(room);
    const workers = creepsOf(room, "worker");
    if (workers.length === 0) continue;
    const d = demand(room);
    const counts = shareCounts(room);
    const urgent: { share: Job; rule: string }[] = [];
    if (!d.haulersCover && starving(room) && counts.have.deliver === 0) urgent.push({ share: "deliver", rule: "deliver" });
    if (d.controllerAtRisk && counts.have.upgrade === 0) urgent.push({ share: "upgrade", rule: "upgrade" });
    for (const u of urgent) {
      // A free worker will take it anyway; otherwise interrupt the fullest worker not upgrading.
      if (workers.some((w) => !w.memory.task || w.memory.task.type === "idle")) continue;
      const victim = workers
        .filter((w) => w.memory.task?.type !== "upgrade")
        .sort((a, b) => b.store[RESOURCE_ENERGY] - a.store[RESOURCE_ENERGY])[0];
      if (!victim) continue;
      log.info("jobs", `${room.name}: emergency, ${victim.name} interrupted for ${u.rule}`);
      release(victim);
      const forced: Rule[] =
        u.share === "deliver"
          ? [{ name: "forced deliver", when: () => true, pick: (c) => (c.store[RESOURCE_ENERGY] > 0 ? pickDeliver(c) : pickHarvest(c)) }]
          : [{ name: "forced upgrade", when: () => true, pick: (c) => (c.store[RESOURCE_ENERGY] > 0 ? pickUpgrade(c) : gatherForUpgrade(c)) }];
      dispatch(victim, forced);
    }
  }
}
