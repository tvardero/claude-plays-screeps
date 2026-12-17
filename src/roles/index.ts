import { isCriticalRoom, mayRun, noteShed, orderCreeps, roomRank } from "../core/budget";
import { describeError, log } from "../core/log";
import { bubble, go } from "./common";
import { noteCreepTick } from "../history";
import { cleanTraffic } from "../core/move";
import { assignFree, promoteNext } from "../pools";
import { isMined, runTask, setTask, targeting } from "../tasks";

type Role = (creep: Creep) => void;

/** Free creep with nothing to do: parks 4 tiles from its home spawn. */
function park(creep: Creep): void {
  const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (spawn && !creep.pos.inRangeTo(spawn, 4)) go(creep, spawn, { range: 4 });
}

/**
 * Worker or hauler: runs its current task. When it ends this tick, the predicted nextTask is promoted if it
 * still holds (and started at once), else the creep asks its pool; nothing fits: it parks.
 */
const pooled: Role = (creep) => {
  const had = !!creep.memory.currentTask;
  if (runTask(creep)) return;
  if (promoteNext(creep) && runTask(creep)) return;
  if (assignFree(creep) && runTask(creep)) return;
  if (had) creep.say(bubble("idle"), Memory.publicSay ?? false);
  park(creep);
};

/** Miner: its never-ending `mine` task. A miner without one takes a source nobody mines. */
const miner: Role = (creep) => {
  if (!creep.memory.currentTask) {
    const room = Game.rooms[creep.memory.homeRoom] ?? creep.room;
    const src = room.find(FIND_SOURCES).find((s) => !isMined(s) && targeting(s.id) === 0) ?? room.find(FIND_SOURCES)[0];
    if (src) setTask(creep, "infinite_mine", src, { reason: "no source" });
  }
  runTask(creep);
};

export const roles: Record<string, Role> = {
  worker: pooled,
  miner,
  hauler: pooled,
};

/** Runs every creep, isolating failures per creep. */
export function runCreeps(): void {
  cleanTraffic();
  for (const creep of orderCreeps(Object.values(Game.creeps), roomRank)) {
    if (creep.spawning) continue;
    // Out of CPU: creeps of critical rooms run up to the hard budget, the rest stop at the soft one.
    if (!mayRun(isCriticalRoom(creep.memory.homeRoom))) {
      noteShed("creeps");
      continue;
    }
    const role = creep.memory.currentTask?.type === "recycle_self" ? runTask : roles[creep.memory.role];
    if (!role) continue;
    try {
      const start = Game.cpu.getUsed();
      role(creep);
      noteCreepTick(creep, Game.cpu.getUsed() - start);
      // Optional: show the current task every tick, not only when it changes.
      if (Memory.sayEveryTick) creep.say(bubble(creep.memory.currentTask?.type ?? "idle"), Memory.publicSay ?? false);
    } catch (err) {
      log.error(`creep ${creep.name}`, describeError(err));
    }
  }
}
