import { describeError, log } from "../core/log";
import { bubble, cleanTraffic, go, task } from "./common";
import { dispatch, HAULER_RULES, release } from "../jobs";
import { runTask } from "../tasks";
import { claimFillTarget } from "./logistics";

type Role = (creep: Creep) => void;

/** Marks the creep idle (free) and parks it 4 tiles from its home spawn. */
function idle(creep: Creep, wasIdle: boolean): void {
  creep.memory.task = { type: "idle", since: Game.time };
  if (!wasIdle) creep.say(bubble("idle"), Memory.publicSay ?? false);
  const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (spawn && !creep.pos.inRangeTo(spawn, 4)) go(creep, spawn, { range: 4 });
}

/**
 * Generic worker. Runs its task until the task is done or invalid, then returns to the free pool and is
 * dispatched by the worker rules at once (src/jobs.ts). No rule passes: idle.
 */
const worker: Role = (creep) => {
  if (runTask(creep)) return;
  const wasIdle = creep.memory.task?.type === "idle";
  release(creep);
  if (!dispatch(creep)) idle(creep, wasIdle);
};

/** Miner: its never-ending `mine` task (set at spawn) does everything. */
const miner: Role = (creep) => {
  if (!runTask(creep)) task(creep, "idle");
};

/**
 * Hauler: runs its task; when free and carrying it spends at once by the hauler rules, when free and
 * empty it waits for the hauler pool to send it to a pickup (src/jobs.ts).
 */
const hauler: Role = (creep) => {
  if (runTask(creep)) return;
  const wasIdle = creep.memory.task?.type === "idle";
  release(creep);
  if (creep.store[RESOURCE_ENERGY] > 0 && dispatch(creep, HAULER_RULES)) return;
  idle(creep, wasIdle);
};

/** Walks to the nearest own spawn and gets recycled for part of its energy back. */
const recycle: Role = (creep) => {
  task(creep, "recycle");
  if (creep.store[RESOURCE_ENERGY] > 0) {
    const target = claimFillTarget(creep);
    if (target && creep.pos.isNearTo(target)) creep.transfer(target, RESOURCE_ENERGY);
  }
  const spawn = creep.pos.findClosestByRange(FIND_MY_SPAWNS) ?? Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (!spawn) return;
  if (spawn.recycleCreep(creep) === ERR_NOT_IN_RANGE) go(creep, spawn);
};

export const roles: Record<string, Role> = {
  worker,
  miner,
  hauler,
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
