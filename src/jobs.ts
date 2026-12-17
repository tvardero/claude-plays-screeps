/**
 * Worker pool dispatcher. Workers without a task are the free pool. A worker leaves the pool with a job
 * (deliver, build, repair, upgrade) and a concrete task object (src/tasks.ts), and returns to the pool
 * only when that task is complete or interrupted (target gone, or emergency preemption). There is no
 * other way back: busy workers are never rebalanced.
 * Jobs are picked by deficit against `allocate`: at least one upgrader (2+ workers, or controller at risk),
 * harvest capped by free source tiles + 1 while sources are not statically mined, the rest by the ratio of
 * outstanding work.
 */
import { structures, roomIndex } from "./core/cache";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { assignSource, sourceSlots } from "./roles/common";
import { sourceContainer } from "./roles/logistics";
import { pickBuild, pickDeliver, pickGather, pickHarvest, pickRepair, pickStock, pickUpgrade, startTask, type TaskPick } from "./tasks";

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

const demandCache: Record<string, { time: number; demand: Demand }> = {};

function demand(room: Room): Demand {
  const hit = demandCache[room.name];
  if (hit && Game.time - hit.time < DEMAND_TTL) return hit.demand;
  const staticMining = isEnabled(room, "staticMining");
  const creeps = Object.values(Game.creeps).filter((c) => c.memory.room === room.name);
  let harvestSlots = 0;
  let covered = true;
  for (const s of room.find(FIND_SOURCES)) {
    const mined =
      staticMining &&
      !!sourceContainer(s) &&
      creeps.some((c) => c.memory.role === "miner" && c.memory.sourceId === s.id) &&
      creeps.some((c) => c.memory.role === "hauler" && c.memory.sourceId === s.id);
    if (!mined) {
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

type Picker = (c: Creep) => TaskPick | null;

/** Task pickers per job: one list while the creep is empty (gather), one while it carries energy (work). */
function pickers(job: Job, room: Room, d: Demand): { gather: Picker[]; work: Picker[] } | null {
  switch (job) {
    case "deliver":
      if (d.haulersCover && d.fillMissing <= 0) return null;
      return {
        gather: d.haulersCover ? [(c) => pickGather(c, false)] : [harvestOrGather],
        work: [pickDeliver, pickStock],
      };
    case "build":
      if (roomIndex(room).sites.length === 0) return null;
      return { gather: [(c) => pickGather(c, false)], work: [pickBuild] };
    case "repair":
      if (d.repairHits <= 0) return null;
      return { gather: [(c) => pickGather(c, false)], work: [pickRepair] };
    default:
      return { gather: [(c) => pickGather(c, true)], work: [pickUpgrade] };
  }
}

/** Delivery workers harvest their own source while it is not statically mined, else take from stores. */
function harvestOrGather(creep: Creep): TaskPick | null {
  const src = assignSource(creep);
  if (src && !sourceContainer(src)) return pickHarvest(creep);
  return pickGather(creep, false);
}

/** Per-tick job counts of busy workers per room (updated as workers are dispatched). */
const busy: Record<string, { time: number; have: Record<Job, number>; total: number }> = {};

function jobCounts(room: Room): { time: number; have: Record<Job, number>; total: number } {
  const hit = busy[room.name];
  if (hit && hit.time === Game.time) return hit;
  const have: Record<Job, number> = { deliver: 0, build: 0, repair: 0, upgrade: 0 };
  let total = 0;
  for (const c of Object.values(Game.creeps)) {
    if (c.memory.role !== "worker" || c.memory.room !== room.name || c.memory.recycle) continue;
    total++;
    if (c.memory.task && c.memory.job) have[c.memory.job]++;
  }
  return (busy[room.name] = { time: Game.time, have, total });
}

/** What a rule sees when it decides for one free worker. */
export interface RuleCtx {
  creep: Creep;
  room: Room;
  d: Demand;
  /** Busy workers per job right now. */
  have: Record<Job, number>;
  /** Desired workers per job (`allocate`). */
  want: Record<Job, number>;
  total: number;
  carrying: boolean;
}

export interface Rule {
  name: string;
  job: Job;
  when: (x: RuleCtx) => boolean;
  /** Only spend carried energy; never start gathering for this rule. */
  spendOnly?: boolean;
}

/**
 * Assignment rules for free workers, in order. The first rule whose condition passes AND whose job has a
 * task available assigns that task. If none pass, the worker idles. Extend by adding rules here.
 */
export const RULES: Rule[] = [
  { name: "nobody feeds a starving spawn", job: "deliver", when: (x) => !x.d.haulersCover && starving(x.room) && x.have.deliver === 0 },
  { name: "controller at risk", job: "upgrade", when: (x) => x.d.controllerAtRisk && x.have.upgrade === 0 },
  { name: "no creep upgrades", job: "upgrade", when: (x) => x.total >= 2 && x.have.upgrade === 0 },
  { name: "deliverers < share", job: "deliver", when: (x) => x.have.deliver < x.want.deliver },
  { name: "builders < share", job: "build", when: (x) => x.have.build < x.want.build },
  { name: "repairers < share", job: "repair", when: (x) => x.have.repair < x.want.repair },
  { name: "carrying, spawn needs energy", job: "deliver", when: (x) => x.carrying, spendOnly: true },
  { name: "carrying, sites to build", job: "build", when: (x) => x.carrying, spendOnly: true },
  { name: "upgraders < share", job: "upgrade", when: (x) => x.have.upgrade < x.want.upgrade },
  { name: "spare energy goes to the controller", job: "upgrade", when: () => true },
];

function starving(room: Room): boolean {
  return room.energyAvailable < Math.min(SPAWN_ENERGY_CAPACITY, room.energyCapacityAvailable);
}

/** Starts a task for `job`: spend energy when carrying (or top up if there is nowhere to spend it), else gather. */
function startJob(creep: Creep, job: Job, room: Room, d: Demand, carrying: boolean, spendOnly = false): boolean {
  const p = pickers(job, room, d);
  if (!p) return false;
  const canTopUp = !spendOnly && creep.store.getFreeCapacity(RESOURCE_ENERGY) > 0;
  const lists = carrying ? [p.work, ...(canTopUp ? [p.gather] : [])] : spendOnly ? [] : [p.gather];
  return lists.some((list) => startTask(creep, list));
}

/**
 * Takes a free worker out of the pool by running RULES (or a forced job). Returns the rule name used,
 * or null when the worker idles.
 */
export function dispatch(creep: Creep, forced?: Job): string | null {
  const room = Game.rooms[creep.memory.room] ?? creep.room;
  const d = demand(room);
  const counts = jobCounts(room);
  const x: RuleCtx = {
    creep,
    room,
    d,
    have: counts.have,
    want: allocate(counts.total, d),
    total: counts.total,
    carrying: creep.store[RESOURCE_ENERGY] > 0,
  };
  const rules: Rule[] = forced ? [{ name: `forced ${forced}`, job: forced, when: () => true }] : RULES;
  for (const rule of rules) {
    if (!rule.when(x)) continue;
    if (!startJob(creep, rule.job, room, d, x.carrying, rule.spendOnly)) continue;
    creep.memory.job = rule.job;
    counts.have[rule.job]++;
    return rule.name;
  }
  return null;
}

/** Puts a worker back into the free pool. */
export function release(creep: Creep): void {
  const job = creep.memory.job;
  const counts = busy[creep.memory.room];
  if (job && counts && counts.time === Game.time && creep.memory.task) counts.have[job]--;
  delete creep.memory.task;
  delete creep.memory.job;
}

/** Emergency preemption: interrupts one busy worker when the room cannot wait. */
export function runJobs(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const workers = Object.values(Game.creeps).filter(
      (c) => c.memory.role === "worker" && c.memory.room === room.name && !c.memory.recycle && !c.spawning,
    );
    if (workers.length === 0) continue;
    const d = demand(room);
    const has = (job: Job) => workers.some((w) => w.memory.job === job && w.memory.task);
    const urgent: Job[] = [];
    if (!d.haulersCover && starving(room) && !has("deliver")) urgent.push("deliver");
    if (d.controllerAtRisk && !has("upgrade")) urgent.push("upgrade");
    for (const job of urgent) {
      // A free worker will take it anyway; otherwise interrupt the fullest non-upgrader.
      if (workers.some((w) => !w.memory.task)) continue;
      const victim = workers
        .filter((w) => w.memory.job !== "upgrade" || job === "upgrade")
        .sort((a, b) => b.store[RESOURCE_ENERGY] - a.store[RESOURCE_ENERGY])[0];
      if (!victim) continue;
      log.info("jobs", `${room.name}: emergency, ${victim.name} interrupted for ${job}`);
      release(victim);
      dispatch(victim, job);
    }
  }
}
