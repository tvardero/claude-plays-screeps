/**
 * Worker pool: one generic "worker" role whose job is assigned by demand.
 * At least one worker upgrades (once there are 2+ workers, or the controller is at risk);
 * the rest are split by the ratio of outstanding work.
 * A worker keeps its job until the job is done (one trip, or nothing left to do), then returns to the
 * pool and is reassigned on the next tick. Every REASSIGN_INTERVAL ticks a fallback rebalance moves
 * workers that held a surplus job for MIN_HOLD ticks. In an emergency (no one delivering without
 * haulers, or the controller at risk with no upgrader) workers are preempted at once.
 */
import { structures, roomIndex } from "./core/cache";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { bubble, sourceSlots } from "./roles/common";
import { sourceContainer } from "./roles/logistics";

export type Job = "deliver" | "build" | "repair" | "upgrade";
export const JOBS: Job[] = ["deliver", "build", "repair", "upgrade"];

export const REASSIGN_INTERVAL = 100;
export const MIN_HOLD = 50;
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

export interface WorkerState {
  name: string;
  job?: Job;
  since: number;
}

/**
 * Moves the fewest workers needed to reach `want`. Workers without a job are placed first;
 * a worker leaves a surplus job only after holding it MIN_HOLD ticks. Pure; returns name -> new job.
 */
export function reassign(
  workers: WorkerState[],
  want: Record<Job, number>,
  now: number,
  urgent: Job[] = [],
): Record<string, Job> {
  const have: Record<Job, number> = { deliver: 0, build: 0, repair: 0, upgrade: 0 };
  for (const w of workers) if (w.job) have[w.job]++;
  const changes: Record<string, Job> = {};
  const deficit = () => JOBS.filter((j) => have[j] < want[j]).sort((a, b) => want[b] - have[b] - (want[a] - have[a]));
  const move = (w: WorkerState, to: Job) => {
    if (w.job) have[w.job]--;
    have[to]++;
    changes[w.name] = to;
  };
  for (const w of workers.filter((x) => !x.job)) move(w, deficit()[0] ?? "upgrade");
  // Emergency preemption: fill an urgent job from the longest-held other job, ignoring MIN_HOLD.
  for (const job of urgent) {
    if (have[job] > 0 || want[job] === 0) continue;
    const victim = workers
      .filter((w) => w.job && w.job !== job && !(w.name in changes))
      .sort((a, b) => a.since - b.since)[0];
    if (victim) move(victim, job);
  }
  const movable = workers
    .filter((w) => w.job && !(w.name in changes) && now - w.since >= MIN_HOLD)
    .sort((a, b) => a.since - b.since);
  for (const w of movable) {
    const from = w.job!;
    if (have[from] <= want[from]) continue;
    const to = deficit()[0];
    if (!to) break;
    move(w, to);
  }
  return changes;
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

/** Jobs that have no worker although the room cannot wait. */
function emergencies(workers: Creep[], d: Demand): Job[] {
  const has = (job: Job) => workers.some((w) => w.memory.job === job);
  const out: Job[] = [];
  if (!d.haulersCover && d.fillMissing > 0 && !has("deliver")) out.push("deliver");
  if (d.controllerAtRisk && !has("upgrade")) out.push("upgrade");
  return out;
}

/** Reassigns worker jobs per room every REASSIGN_INTERVAL ticks, and at once for new workers. */
export function runJobs(): void {
  const byRoom: Record<string, Creep[]> = {};
  for (const c of Object.values(Game.creeps)) {
    if (c.memory.role === "worker" && !c.memory.recycle) (byRoom[c.memory.room] ??= []).push(c);
  }
  for (const [roomName, workers] of Object.entries(byRoom)) {
    const room = Game.rooms[roomName];
    if (!room) continue;
    const d = demand(room);
    const urgent = emergencies(workers, d);
    const free = workers.some((w) => !w.memory.job);
    if (!free && urgent.length === 0 && Game.time % REASSIGN_INTERVAL !== 0) continue;
    const want = allocate(workers.length, d);
    const states = workers.map((w) => ({ name: w.name, job: w.memory.job, since: w.memory.jobSince ?? 0 }));
    const changes = reassign(states, want, Game.time, urgent);
    for (const [name, job] of Object.entries(changes)) {
      const c = Game.creeps[name];
      c.memory.job = job;
      c.memory.jobSince = Game.time;
      c.memory.task = job;
      c.say(bubble(job), Memory.publicSay ?? false);
      if (job !== "deliver") delete c.memory.sourceId;
    }
    if (Object.keys(changes).length > 0) {
      log.debug("jobs", `${roomName}: ${JSON.stringify(want)} changed ${JSON.stringify(changes)}`);
    }
  }
}
