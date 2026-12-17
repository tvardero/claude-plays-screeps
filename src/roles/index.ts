import { describeError, log } from "../core/log";
import { bubble, cleanTraffic, go, task } from "./common";
import { dispatch, release } from "../jobs";
import { runTask } from "../tasks";
import { claimFillTarget } from "./logistics";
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
 * Generic worker. Runs its task object until the task is done or invalid, then returns to the free
 * pool and is dispatched to a new job and task at once (src/jobs.ts).
 */
const worker: Role = (creep) => {
  if (runTask(creep)) return;
  const wasIdle = creep.memory.task?.type === "idle";
  release(creep);
  if (dispatch(creep)) return;
  // No rule passed: idle out of the way, 4 tiles from the spawn.
  creep.memory.task = { type: "idle", state: { since: Game.time } };
  if (!wasIdle) creep.say(bubble("idle"), Memory.publicSay ?? false);
  const spawn = Game.rooms[creep.memory.room]?.find(FIND_MY_SPAWNS)[0];
  if (spawn && !creep.pos.inRangeTo(spawn, 4)) go(creep, spawn, { range: 4 });
};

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
