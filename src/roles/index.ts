import { describeError, log } from "../core/log";
import { bubble, go, task } from "./common";
import { cleanTraffic } from "../core/move";
import { assignFree } from "../pools";
import { isMined, runTask, setTask, targeting } from "../tasks";
import { claimFillTarget } from "./logistics";

type Role = (creep: Creep) => void;

/** Free creep with nothing to do: parks 4 tiles from its home spawn. */
function park(creep: Creep): void {
  const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (spawn && !creep.pos.inRangeTo(spawn, 4)) go(creep, spawn, { range: 4 });
}

/**
 * Worker or hauler: runs its task. When the task ends this tick, the creep asks its pool for the next one
 * at once (same conditions as the pools process) so no tick is lost; nothing fits: it parks.
 */
const pooled: Role = (creep) => {
  const had = !!creep.memory.task;
  if (runTask(creep)) return;
  if (assignFree(creep) && runTask(creep)) return;
  if (had) creep.say(bubble("idle"), Memory.publicSay ?? false);
  park(creep);
};

/** Miner: its never-ending `mine` task. A miner without one takes a source nobody mines. */
const miner: Role = (creep) => {
  if (!creep.memory.task) {
    const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
    const src = room.find(FIND_SOURCES).find((s) => !isMined(s) && targeting(s.id) === 0) ?? room.find(FIND_SOURCES)[0];
    if (src) setTask(creep, "mine", src);
  }
  runTask(creep);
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
  worker: pooled,
  miner,
  hauler: pooled,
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
