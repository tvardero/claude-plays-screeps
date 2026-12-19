import { assignFrom, HAULER_CONDITIONS } from "../pools";
import { remoteRoadTiles, remoteFor, remoteGoal, remotesOf, remoteUnsafe, sourceDistance } from "../remote";
import { clearTask, findLoose, findLoot, runTask, setTask, targeting, HAUL_MIN_SHARE } from "../tasks";
import { structures } from "../core/cache";
import { go } from "./common";

/** A remote hauler heads home once it holds this share of its capacity. */
export const REMOTE_FULL_SHARE = 0.75;

/** Remote miner: its never-ending `remote_mine` task (set at spawn; a miner without one takes its home's first remote). */
export function remoteMiner(creep: Creep): void {
  if (!creep.memory.currentTask) {
    const room = remotesOf(creep.memory.homeRoom)[0];
    if (!room) return;
    creep.memory.currentTask = { type: "remote_mine", room, since: Game.time, reason: "no task" };
  }
  runTask(creep);
}

/** Reserver: its never-ending `reserve` task. */
export function reserver(creep: Creep): void {
  if (!creep.memory.currentTask) {
    const room = remotesOf(creep.memory.homeRoom)[0];
    if (!room) return;
    creep.memory.currentTask = { type: "reserve", room, since: Game.time, reason: "no task" };
  }
  runTask(creep);
}

/** Remote containers with a quarter load net of haulers going, else abandoned hostile structures with energy. */
function remotePickup(creep: Creep): StructureContainer | AnyStructure | Ruin | null {
  const cap = creep.store.getCapacity(RESOURCE_ENERGY);
  const boxes = structures<StructureContainer>(creep.room, STRUCTURE_CONTAINER).filter(
    (s) => s.store[RESOURCE_ENERGY] - targeting(s.id) * cap >= cap * HAUL_MIN_SHARE,
  );
  const box = creep.pos.findClosestByRange(boxes);
  if (box) return box;
  return findLoot(creep);
}

/**
 * Remote hauler: gathers in its remote room (loose energy, containers, then loot) until 75% full, carries it home and
 * spends it there like a home hauler (spawn, extensions, towers, controller container, storage). Near the end of its
 * life it recycles at home once empty. Goes home while its remote is unsafe.
 */
export function remoteHauler(creep: Creep): void {
  // Drop a gather task in a remote room that turned unsafe: head home with what it has.
  if (creep.room.name !== creep.memory.homeRoom && remoteUnsafe(creep.room.name) && creep.memory.currentTask) clearTask(creep);
  if (runTask(creep)) return;
  const home = Game.rooms[creep.memory.homeRoom];
  const energy = creep.store[RESOURCE_ENERGY];
  const cap = creep.store.getCapacity(RESOURCE_ENERGY);
  const remote = remoteFor(creep);
  const d = remote ? sourceDistance(remote) : 0;
  const ttl = creep.ticksToLive ?? CREEP_LIFE_TIME;
  const spawn = home?.find(FIND_MY_SPAWNS)[0];

  const heading = energy >= cap * REMOTE_FULL_SHARE || !remote || creep.room.name !== remote || ttl < d * 1.5 + 20;
  if (energy > 0 && heading) {
    // Spend a little of the load on the remote road in passing: build a road site in reach, else repair the road
    // underfoot, and keep walking. Standing still to build starved home (1 WORK builds 5/tick; full remote
    // containers overflowed while every hauler sat on a site).
    const onRoute = creep.room.name !== creep.memory.homeRoom || remoteRoadTiles([creep.pos], creep.memory.homeRoom).length > 0;
    if (onRoute && creep.getActiveBodyparts(WORK) > 0) {
      const site = creep.pos.findInRange(FIND_MY_CONSTRUCTION_SITES, 3).find((s) => s.structureType === STRUCTURE_ROAD);
      if (site) creep.build(site);
      else {
        const road = creep.pos.lookFor(LOOK_STRUCTURES).find((s) => s.structureType === STRUCTURE_ROAD && s.hits < s.hitsMax * 0.6);
        if (road) creep.repair(road);
      }
    }
    if (creep.room.name !== creep.memory.homeRoom) {
      const dest = home?.storage ?? spawn;
      if (dest) go(creep, dest, { range: 3 });
      return;
    }
    if (assignFrom(creep, HAULER_CONDITIONS)) {
      runTask(creep);
      return;
    }
    if (!remote || energy >= cap * REMOTE_FULL_SHARE) return;
  }
  if (energy === 0 && spawn && ttl < d * 2 + 30) {
    setTask(creep, "recycle_self", spawn, { reason: "end of life" });
    runTask(creep);
    return;
  }
  if (!remote) {
    if (spawn) go(creep, spawn, { range: 5 });
    return;
  }
  if (creep.room.name !== remote) {
    const g = remoteGoal(remote);
    go(creep, g.pos, { range: g.range });
    return;
  }
  const loose = findLoose(creep, false);
  if (loose) {
    setTask(creep, "amount" in loose ? "pickup" : "take", loose, { reason: "remote loose energy" });
    runTask(creep);
    return;
  }
  const box = remotePickup(creep);
  if (box) {
    setTask(creep, "take", box as StructureContainer, { reason: "structureType" in box && box.structureType === STRUCTURE_CONTAINER ? "remote container" : "loot" });
    runTask(creep);
    return;
  }
  const g = remoteGoal(remote);
  go(creep, g.pos, { range: 3 });
}
