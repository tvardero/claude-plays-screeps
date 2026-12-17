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

/**
 * Generic worker; the jobs process (src/jobs.ts) gives it a job. A worker returns itself to the pool
 * (clears its job) when a trip is done (it ran empty after working) or when its job has nothing left to do.
 */
const worker: Role = (creep) => {
  const job = creep.memory.job ?? "upgrade";
  const wasWorking = creep.memory.working ?? false;
  if (!updateWorking(creep)) {
    if (wasWorking) delete creep.memory.job; // trip finished: back to the pool
    if (job === "deliver") return harvestOrCollect(creep);
    return collectEnergy(creep, job === "upgrade");
  }
  let done = false;
  switch (job) {
    case "deliver":
      if (!deliver(creep)) {
        done = true;
        if (!build(creep) && !fillControllerContainer(creep)) upgrade(creep);
      }
      break;
    case "build":
      if (!build(creep)) {
        done = true;
        if (!repair(creep)) upgrade(creep);
      }
      break;
    case "repair":
      if (!repair(creep)) {
        done = true;
        if (!build(creep)) upgrade(creep);
      }
      break;
    default:
      upgrade(creep);
  }
  if (done) delete creep.memory.job; // nothing left for this job: back to the pool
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
