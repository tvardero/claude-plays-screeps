import { isCriticalRoom, mayRun, noteShed, orderCreeps, roomRank } from "../core/budget";
import { describeError, log } from "../core/log";
import { bubble, go } from "./common";
import { noteCreepTick } from "../history";
import { cleanTraffic } from "../core/move";
import { assignFree, promoteNext } from "../pools";
import { isMined, runTask, setTask, targeting } from "../tasks";
import { inDefense, roomThreat } from "../defense";
import { remoteHauler, remoteMiner, reserver } from "./remote";
import { scout } from "./scout";
import { raider } from "../raid";
import { roomParkSpots } from "../parking";

type Role = (creep: Creep) => void;

/**
 * Free creep with nothing to do: parks on the nearest free parking spot around its home spawn (bare tile, not next
 * to anything creeps work at, not a choke; see `src/parking.ts`). Stays put while its tile is still a spot.
 */
function park(creep: Creep): void {
  const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (!spawn) return;
  const room = spawn.room;
  const spots = roomParkSpots(spawn);
  const home = creep.room.name === room.name;
  if (home && spots.some((s) => s.x === creep.pos.x && s.y === creep.pos.y)) return;
  let best: RoomPosition | null = null;
  let bestD = Infinity;
  for (const s of spots) {
    const d = home ? creep.pos.getRangeTo(s.x, s.y) : Math.max(Math.abs(s.x - spawn.pos.x), Math.abs(s.y - spawn.pos.y));
    if (d >= bestD) continue;
    if (room.lookForAt(LOOK_CREEPS, s.x, s.y).length > 0) continue;
    best = new RoomPosition(s.x, s.y, room.name);
    bestD = d;
  }
  if (best) go(creep, best, { range: 0 });
  else if (!creep.pos.inRangeTo(spawn, 4)) go(creep, spawn, { range: 4 });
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

/** Dedicated upgrader: its never-ending `infinite_upgrade` task at the controller container. */
const upgrader: Role = (creep) => {
  if (!creep.memory.currentTask) {
    const ctrl = (Game.rooms[creep.memory.homeRoom] ?? creep.room).controller;
    if (ctrl?.my) setTask(creep, "infinite_upgrade", ctrl, { reason: "no task" });
  }
  runTask(creep);
};

/**
 * Defender: its never-ending `defend` task. Once the home room is back in PEACE with no dangerous enemy left, it
 * goes to be recycled.
 */
const defender: Role = (creep) => {
  const home = creep.memory.homeRoom;
  if (!inDefense(home) && !roomThreat(home)?.dangerous) {
    const spawn = Game.rooms[home]?.find(FIND_MY_SPAWNS)[0];
    if (spawn) {
      setTask(creep, "recycle_self", spawn, { reason: "peace" });
      runTask(creep);
      return;
    }
  }
  if (!creep.memory.currentTask) {
    const ctrl = (Game.rooms[home] ?? creep.room).controller;
    if (ctrl) setTask(creep, "defend", ctrl, { reason: "no task" });
  }
  runTask(creep);
};

export const roles: Record<string, Role> = {
  defender,
  worker: pooled,
  miner,
  upgrader,
  hauler: pooled,
  remote_miner: remoteMiner,
  remote_hauler: remoteHauler,
  reserver,
  remote_defender: (creep) => {
    if (!creep.memory.currentTask) {
      const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
      if (spawn) setTask(creep, "recycle_self", spawn, { reason: "no task" });
    }
    runTask(creep);
  },
  scout,
  raider,
};

/**
 * Kernel processes that run creeps, one per role group, in this order. Critical groups run creeps of critical rooms
 * up to the hard budget; the rest stop at the soft budget.
 */
export const CREEP_GROUPS: { name: string; roles: string[]; critical: boolean }[] = [
  { name: "defenders", roles: ["defender"], critical: true },
  { name: "workers", roles: ["miner", "worker", "upgrader"], critical: true },
  { name: "haulers", roles: ["hauler"], critical: true },
  { name: "offender", roles: ["scout", "raider"], critical: false },
  { name: "remoteDefense", roles: ["remote_defender"], critical: false },
  { name: "remote", roles: ["remote_miner", "remote_hauler", "reserver"], critical: false },
];

/** Creeps by role group, ordered by home-room importance then role; rebuilt once per tick. */
let grouped: { time: number; byGroup: Record<string, Creep[]> } = { time: -1, byGroup: {} };
function groupCreeps(): Record<string, Creep[]> {
  if (grouped.time === Game.time) return grouped.byGroup;
  cleanTraffic();
  const groupOf: Record<string, string> = {};
  for (const g of CREEP_GROUPS) for (const r of g.roles) groupOf[r] = g.name;
  const byGroup: Record<string, Creep[]> = {};
  for (const creep of orderCreeps(Object.values(Game.creeps), roomRank)) {
    const g = groupOf[creep.memory.role];
    if (g) (byGroup[g] ??= []).push(creep);
  }
  grouped = { time: Game.time, byGroup };
  return byGroup;
}

/** Runs the creeps of one role group, isolating failures per creep. */
export function runCreepGroup(group: string, critical: boolean): void {
  for (const creep of groupCreeps()[group] ?? []) {
    if (creep.spawning) continue;
    // Out of CPU: creeps of critical rooms run up to the hard budget, the rest stop at the soft one.
    if (!mayRun(critical && isCriticalRoom(creep.memory.homeRoom))) {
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
