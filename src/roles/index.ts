import { describeError, log } from "../core/log";
import {
  build,
  cleanTraffic,
  collectEnergy,
  fillControllerContainer,
  go,
  assignSource,
  harvest,
  repair,
  task,
  updateWorking,
  upgrade,
} from "./common";
import { claimFillTarget, sourceContainer } from "./logistics";
import { hauler, miner } from "./mining";

type Role = (creep: Creep) => void;

/** Fills spawn, extensions and towers. Returns false when nothing needs energy. */
export function deliver(creep: Creep): boolean {
  const target = claimFillTarget(creep);
  if (!target) return false;
  task(creep, "deliver");
  if (creep.transfer(target, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, target);
  return true;
}

type Action = (creep: Creep) => boolean;

/** What each job does with a full load, in order; later entries are fallbacks for the same trip. */
const PLANS: Record<NonNullable<CreepMemory["job"]>, Action[]> = {
  deliver: [deliver, build, fillControllerContainer, upgradeAction],
  build: [build, repair, upgradeAction],
  repair: [repair, build, upgradeAction],
  upgrade: [upgradeAction],
};

function upgradeAction(creep: Creep): boolean {
  upgrade(creep);
  return true;
}

/** Per creep, how far down its job's plan the current trip has fallen (heap). Never moves back up. */
const tripStep: Record<string, number> = {};

/**
 * Generic worker; the jobs process (src/jobs.ts) gives it a job. The worker commits to that job for a
 * whole trip: if the job runs out of targets mid-trip it moves on to the next fallback and stays there,
 * never flipping back. It returns itself to the pool (clears its job) only when the trip ends (runs empty).
 */
const worker: Role = (creep) => {
  const job = creep.memory.job ?? "upgrade";
  const wasWorking = creep.memory.working ?? false;
  if (!updateWorking(creep)) {
    delete tripStep[creep.name];
    if (wasWorking) {
      delete creep.memory.job; // trip finished: back to the pool, reassigned next tick
      return;
    }
    if (job === "deliver") return harvestOrCollect(creep);
    return collectEnergy(creep, job === "upgrade");
  }
  const plan = PLANS[job];
  for (let i = tripStep[creep.name] ?? 0; i < plan.length; i++) {
    if (plan[i](creep)) {
      tripStep[creep.name] = i;
      return;
    }
  }
};

/** Delivery workers harvest their source while it is not statically mined, else pick up from stores. */
function harvestOrCollect(creep: Creep): void {
  const src = assignSource(creep);
  if (src && !sourceContainer(src)) return harvest(creep);
  collectEnergy(creep);
}

/** Walks to the nearest own spawn and gets recycled for part of its energy back. */
const recycle: Role = (creep) => {
  task(creep, "recycle");
  if (creep.store[RESOURCE_ENERGY] > 0) {
    const target = claimFillTarget(creep);
    if (target && creep.pos.isNearTo(target)) creep.transfer(target, RESOURCE_ENERGY);
  }
  const spawn = creep.pos.findClosestByRange(FIND_MY_SPAWNS) ?? Game.rooms[creep.memory.room]?.find(FIND_MY_SPAWNS)[0];
  if (!spawn) return;
  if (spawn.recycleCreep(creep) === ERR_NOT_IN_RANGE) go(creep, spawn);
};

export const roles: Record<string, Role> = {
  worker,
  miner,
  hauler: (creep) => hauler(creep, deliver),
};

/** Runs every creep, isolating failures per creep. */
export function runCreeps(): void {
  cleanTraffic();
  for (const name in tripStep) if (!(name in Game.creeps)) delete tripStep[name];
  for (const creep of Object.values(Game.creeps)) {
    if (creep.spawning) continue;
    const role = creep.memory.recycle ? recycle : roles[creep.memory.role];
    if (!role) continue;
    try {
      role(creep);
    } catch (err) {
      log.error(`creep ${creep.name}`, describeError(err));
    }
  }
}
