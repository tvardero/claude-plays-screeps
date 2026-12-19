import { assignFrom, HAULER_CONDITIONS } from "../pools";
import { lootTargets, remoteRoadTiles, remoteFor, remoteGoal, remotesOf, remoteUnsafe, sourceDistance } from "../remote";
import { clearTask, findLoose, findLoot, runTask, setTask, targeting, HAUL_MIN_SHARE } from "../tasks";
import { structures } from "../core/cache";
import { go } from "./common";
import { park, standNear } from "../parking";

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

/** With no energy left to take in its remote room, a hauler heads home once it holds this share of its capacity. */
export const REMOTE_HOME_SHARE = 0.25;

/**
 * Least energy a remote pickup must hold (net of haulers already going) for a hauler with `carried` energy: an
 * empty hauler waits for a quarter load, one already carrying some tops up from any energy. Pure.
 */
export function remotePickupMin(carried: number, cap: number): number {
  return carried > 0 ? 1 : cap * HAUL_MIN_SHARE;
}

/**
 * Abandoned storage first, then ruins and other abandoned hostile structures with energy; mined energy last:
 * remote containers holding `remotePickupMin` net of haulers going.
 */
function remotePickup(creep: Creep): StructureContainer | AnyStructure | Ruin | null {
  const cap = creep.store.getCapacity(RESOURCE_ENERGY);
  const storage = lootTargets(creep.room).find(
    (s) => s.structureType === STRUCTURE_STORAGE && s.store[RESOURCE_ENERGY] - targeting(s.id) * cap > 0,
  );
  if (storage) return storage;
  const loot = findLoot(creep);
  if (loot) return loot;
  const min = remotePickupMin(creep.store[RESOURCE_ENERGY], cap);
  const boxes = structures<StructureContainer>(creep.room, STRUCTURE_CONTAINER).filter(
    (s) => s.store[RESOURCE_ENERGY] - targeting(s.id) * cap >= min,
  );
  return creep.pos.findClosestByRange(boxes);
}

/**
 * Carries the load home, spending a little on the remote road in passing (builds a road site in reach, else repairs
 * the road underfoot, and keeps walking: standing still to build starved home), and spends it there through the
 * hauler conditions. True when it acted.
 */
function deliverHome(creep: Creep, home: Room | undefined, spawn: StructureSpawn | undefined): boolean {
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
    return true;
  }
  if (assignFrom(creep, HAULER_CONDITIONS)) {
    runTask(creep);
    return true;
  }
  return false;
}

/**
 * Remote hauler: gathers in its remote room (loose energy, then abandoned storage, then ruins and other loot, mined energy in containers last) until full; once the room has no
 * energy left to take, it carries home what it has if that is at least a quarter load (else waits). At home it spends like a home hauler (spawn, extensions, towers,
 * controller container, storage); a partial load with nothing to fill goes back to top up. Near the end of its life
 * it recycles at home once empty. Goes home while its remote is unsafe.
 */
export function remoteHauler(creep: Creep): void {
  // Drop a gather task in a remote room that turned unsafe: head home with what it has.
  if (creep.room.name !== creep.memory.homeRoom && remoteUnsafe(creep.room.name) && creep.memory.currentTask) clearTask(creep);
  if (runTask(creep)) return;
  const home = Game.rooms[creep.memory.homeRoom];
  const energy = creep.store[RESOURCE_ENERGY];
  const full = creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0;
  const remote = remoteFor(creep);
  const d = remote ? sourceDistance(remote) : 0;
  const ttl = creep.ticksToLive ?? CREEP_LIFE_TIME;
  const spawn = home?.find(FIND_MY_SPAWNS)[0];

  const heading = full || !remote || creep.room.name !== remote || ttl < d * 1.5 + 20;
  if (energy > 0 && heading) {
    if (deliverHome(creep, home, spawn)) return;
    if (!remote || full) return;
  }
  if (energy === 0 && spawn && ttl < d * 2 + 30) {
    setTask(creep, "recycle_self", spawn, { reason: "end of life" });
    runTask(creep);
    return;
  }
  if (!remote) {
    park(creep);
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
  // Nothing left to take: carry home a load of at least a quarter, else wait for the containers to fill.
  if (energy >= creep.store.getCapacity(RESOURCE_ENERGY) * REMOTE_HOME_SHARE) {
    deliverHome(creep, home, spawn);
    return;
  }
  const g = remoteGoal(remote);
  standNear(creep, g.pos, 3);
}
