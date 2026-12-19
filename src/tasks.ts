/**
 * Tasks. A creep's current task is `creep.memory.currentTask`, a flat object: `type` picks the logic in `TASKS`,
 * `target` is the target's id, fixed at assignment (never re-searched), `since` the start tick, and any other field is type-specific (`until` for repair). No task means the creep is free and its pool (src/pools.ts) assigns one.
 * Each task's own logic decides when it ends (`ended`); pools may also erase a task (emergencies).
 */
import { taskDone, taskReplaced } from "./history";
import { BARRIER_CRITICAL, BARRIER_TOPUP_BELOW, weakestBarrier } from "./barriers";
import { roomIndex, structures } from "./core/cache";
import { go, withCreeps } from "./core/move";
import { isQuietTile, workSpot } from "./parking";
import { bubble } from "./roles/common";
import { defend, remoteDefend } from "./combat";
import { lootTargets, pathBetween, remoteGoal, remoteUnsafe } from "./remote";
import { BACKLOG, claimFillTarget, controllerContainer, controllerLink, hubLink, needsEnergy, sourceContainer, sourceLink } from "./roles/logistics";

export type TaskType =
  | "harvest"
  | "pickup"
  | "take"
  | "deliver"
  | "build"
  | "repair"
  | "emergency_deliver"
  | "stockpile"
  | "upgrade_controller"
  | "infinite_mine"
  | "infinite_upgrade"
  | "defend"
  | "remote_mine"
  | "reserve"
  | "remote_defend"
  | "recycle_self";

export type Task = CreepTask;
type Target = _HasId & { pos: RoomPosition };

export interface TaskDef {
  /** What follows this task: gather (the creep will be empty) or spend (it will carry energy). None: nothing. */
  then?: "gather" | "spend";
  /** The task is over: its goal is met, the creep can't go on, or the target is gone. */
  ended(creep: Creep, target: Target | null, task: Task): boolean;
  /** One tick of work. */
  run(creep: Creep, target: Target | null, task: Task): void;
}

const energy = (c: Creep) => c.store[RESOURCE_ENERGY];
const full = (c: Creep) => c.store.getFreeCapacity(RESOURCE_ENERGY) === 0;
const empty = (c: Creep) => energy(c) === 0;

/** Energy stores next to the controller (link, container) that upgraders refill from. */
function controllerStores(room: Room): (StructureLink | StructureContainer)[] {
  return [controllerLink(room), controllerContainer(room)].filter(
    (s): s is StructureLink | StructureContainer => !!s && s.store[RESOURCE_ENERGY] > 0,
  );
}

/** A miner or dedicated upgrader repairs its own container or link below this share of hits. */
export const OWN_STORE_REPAIR_BELOW = 0.8;

/**
 * The store a static creep should repair this tick: the most damaged (by share) of `stores` below
 * `OWN_STORE_REPAIR_BELOW` of its hits and within repair range. Null when the creep has no energy. Pure.
 */
export function ownStoreToRepair<T extends { hits: number; hitsMax: number }>(
  carried: number,
  stores: { s: T; range: number }[],
): T | null {
  if (carried <= 0) return null;
  let best: T | null = null;
  for (const { s, range } of stores) {
    if (range > 3 || s.hits >= s.hitsMax * OWN_STORE_REPAIR_BELOW) continue;
    if (!best || s.hits / s.hitsMax < best.hits / best.hitsMax) best = s;
  }
  return best;
}

/** Repairs the creep's own worn container or link (see `ownStoreToRepair`); true when it did. */
function maintainOwn(c: Creep, stores: (Structure | null)[]): boolean {
  const s = ownStoreToRepair(
    energy(c),
    stores.filter((x): x is Structure => !!x).map((x) => ({ s: x, range: c.pos.getRangeTo(x) })),
  );
  if (!s) return false;
  c.repair(s);
  return true;
}

/** Upgraders that keep refilling at the controller however much other work waits (the pool's upgrader cap). */
export const DEDICATED_UPGRADERS = 2;

/**
 * An upgrader keeps refilling at the controller when it ranks among the dedicated upgraders, or the room
 * has nothing to build. Otherwise it runs empty and goes back to its pool, which sends it to the sites. Pure.
 */
export function upgraderRefills(rank: number, sites: number, dedicated = 0): boolean {
  if (dedicated > 0) return false;
  return rank < DEDICATED_UPGRADERS || sites === 0;
}

/** Upgraders of the creep's home room before it by name (stable order, so the same ones stay). */
function upgraderRank(c: Creep): number {
  let rank = 0;
  for (const o of Object.values(Game.creeps)) {
    if (o.name < c.name && o.memory.homeRoom === c.memory.homeRoom && o.memory.currentTask?.type === "upgrade_controller") rank++;
  }
  return rank;
}

const refills = (c: Creep) => upgraderRefills(upgraderRank(c), roomIndex(c.room).sites.length, upgraders(c.memory.homeRoom));

export const TASKS: Record<TaskType, TaskDef> = {
  /** Ends when full, or the source is exhausted or gone. */
  /**
   * Harvest from a reserved tile (`x`/`y`, deepest free tile first). The +1 overflow creep has no tile: it
   * keeps pathing next to the source and reserves a tile as soon as one frees up. Once full (or the source is
   * exhausted) it gives up its tile and steps out of range 1 of the source; only then the task ends.
   */
  harvest: {
    then: "spend",
    ended: (c, t) => !t || (harvestDone(c, t as Source) && !c.pos.isNearTo(t)),
    run: (c, t, task) => {
      const source = t as Source;
      if (harvestDone(c, source)) {
        delete task.x;
        delete task.y;
        return stepAway(c, source.pos);
      }
      if (task.x === undefined || task.y === undefined) {
        const spot = freeHarvestSpot(source, c.name);
        if (spot) {
          task.x = spot.x;
          task.y = spot.y;
          reservedSpots(source.id).add(`${spot.x},${spot.y}`);
        }
      }
      if (c.pos.isNearTo(source)) c.harvest(source);
      if (task.x !== undefined && task.y !== undefined) {
        if (c.pos.x !== task.x || c.pos.y !== task.y) go(c, new RoomPosition(task.x, task.y, source.room.name), { range: 0 });
      } else if (!c.pos.isNearTo(source)) go(c, source);
    },
  },
  /** Ends when the pile is gone or the creep is full. */
  pickup: {
    then: "spend",
    ended: (c, t) => !t || full(c),
    run: (c, t) => {
      if (c.pickup(t as Resource) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /** Withdraw from a container, link, storage, tombstone or ruin. Ends when it is empty or the creep is full. */
  take: {
    then: "spend",
    ended: (c, t) => !t || (t as StructureContainer).store[RESOURCE_ENERGY] === 0 || full(c),
    run: (c, t) => {
      if (c.withdraw(t as StructureContainer, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /**
   * Put energy into the target: a spawn, extension or tower (ends when it needs nothing more after other
   * carriers' claims), or the controller container (ends when full). Also ends
   * when the creep is empty.
   */
  deliver: {
    then: "gather",
    ended: (c, t) => !t || empty(c) || (isFillable(t) ? needsEnergy(t, c) <= 0 : (t as StructureContainer).store.getFreeCapacity(RESOURCE_ENERGY) === 0),
    run: (c, t) => {
      if (c.transfer(t as StructureExtension, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /** Put energy into storage (terminal later). Ends when the creep is empty or storage is full. */
  stockpile: {
    then: "gather",
    ended: (c, t) => !t || empty(c) || (t as StructureStorage).store.getFreeCapacity(RESOURCE_ENERGY) === 0,
    run: (c, t) => {
      if (c.transfer(t as StructureStorage, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },

  /**
   * Top up the closest spawn or extension (room energy in spawns and extensions below 300) or a tower
   * (below 500). Ends when that is no longer true, the target is full, or the creep is empty.
   */
  emergency_deliver: {
    then: "gather",
    ended: (c, t) => !t || empty(c) || !belowMin(t as EmergencyTarget),
    run: (c, t) => {
      if (c.transfer(t as EmergencyTarget, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, t!);
    },
  },
  /** Ends when the creep is empty or the site is finished. */
  build: {
    then: "gather",
    ended: (c, t) => !t || empty(c),
    run: (c, t) => {
      const res = c.build(t as ConstructionSite);
      if (res === OK || res === ERR_NOT_IN_RANGE) workFrom(c, t!);
    },
  },

  /** Ends when the creep is empty or the structure reaches `until` hits. */
  repair: {
    then: "gather",
    ended: (c, t, task) => !t || empty(c) || (t as Structure).hits >= (task.until ?? (t as Structure).hitsMax),
    run: (c, t) => {
      const res = c.repair(t as Structure);
      if (res === OK || res === ERR_NOT_IN_RANGE) workFrom(c, t!);
    },
  },
  /**
   * Upgrade the controller. An empty upgrader refills from the controller link or container and keeps
   * upgrading; ends when it is empty and those are empty too. Upgraders past the dedicated ones stop
   * refilling while construction sites wait, so they run empty, end and go build.
   */
  upgrade_controller: {
    then: "gather",
    ended: (c, t) => !t || !(t as StructureController).my || (empty(c) && (controllerStores(c.room).length === 0 || !refills(c))),
    run: (c, t) => {
      if (empty(c)) {
        const store = c.pos.findClosestByRange(controllerStores(c.room));
        if (store && c.withdraw(store, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(c, store);
        return;
      }
      const ctrl = t as StructureController;
      if (c.upgradeController(ctrl) === ERR_NOT_IN_RANGE) {
        // Head for a free tile next to the controller container that is in upgrade range (refills without
        // walking), else anywhere in range.
        const spot = upgraders(c.memory.homeRoom) > 0 ? null : upgradeStand(c);
        if (spot) go(c, spot, { range: 0 });
        else go(c, ctrl, { range: 3 });
      } else if (c.store.getFreeCapacity(RESOURCE_ENERGY) > 0 && refills(c)) {
        // Top up from an adjacent controller store while upgrading, to never walk away.
        const near = controllerStores(c.room).find((s) => c.pos.isNearTo(s));
        if (near) c.withdraw(near, RESOURCE_ENERGY);
      }
    },
  },
  /**
   * Dedicated upgrader: takes a free stand tile next to the controller container (in range 3 of the
   * controller), stays there and upgrades forever, withdrawing from the container or link next to it every
   * tick it has room. Repairs that container or link instead of upgrading while it is worn. Ends only when
   * the controller is lost.
   */
  infinite_upgrade: {
    ended: (_c, t) => !t || !(t as StructureController).my,
    run: (c, t, task) => {
      const ctrl = t as StructureController;
      if (task.x === undefined || task.y === undefined) {
        const spot = upgradeStand(c);
        if (spot) {
          task.x = spot.x;
          task.y = spot.y;
        }
      }
      if (task.x !== undefined && task.y !== undefined && (c.pos.x !== task.x || c.pos.y !== task.y)) {
        go(c, new RoomPosition(task.x, task.y, ctrl.room.name), { range: 0 });
      } else if (!c.pos.inRangeTo(ctrl, 3)) go(c, ctrl, { range: 3 });
      // Repair and upgrade both spend energy seen at tick start: one or the other.
      if (!maintainOwn(c, [controllerContainer(ctrl.room), controllerLink(ctrl.room)]) && energy(c) > 0) c.upgradeController(ctrl);
      if (c.store.getFreeCapacity(RESOURCE_ENERGY) > 0) {
        const near = controllerStores(c.room).find((s) => c.pos.isNearTo(s));
        if (near) c.withdraw(near, RESOURCE_ENERGY);
      }
    },
  },
  /**
   * Static miner: parks on the source's container and harvests forever (never ends); energy drops into
   * the container. With a CARRY part: repairs its worn container or link instead of harvesting, else fills the
   * link next to it.
   */
  infinite_mine: {
    ended: () => false,
    run: (c, t) => {
      if (!t) return;
      const source = t as Source;
      const box = sourceContainer(source);
      const spot = box?.pos ?? source.pos;
      const range = box ? 0 : 1;
      // A replacement waits near the container until the old miner on it dies or recycles.
      const holder = box && !c.pos.isEqualTo(box.pos) ? box.pos.lookFor(LOOK_CREEPS)[0] : undefined;
      if (holder) return waitNear(c, box!.pos);
      if (c.pos.getRangeTo(spot) > range) return go(c, spot, { range });
      if (c.store.getCapacity() > 0) {
        const link = sourceLink(source);
        if (maintainOwn(c, [box, link])) return;
        if (link && c.pos.isNearTo(link) && full(c)) c.transfer(link, RESOURCE_ENERGY);
      }
      c.harvest(source);
    },
  },

  /**
   * Remote miner in `task.room`: walks there (to its source, or the room center before the room was seen), takes
   * the source in `target` or the one fewest miners hold, and then mines like `infinite_mine` once the source has a
   * container. Before that it places a container site on the first tile of the path home and builds it from what it
   * harvests. Goes home while the room is unsafe. Never ends.
   */
  remote_mine: {
    ended: () => false,
    run: (c, t, task) => {
      const room = task.room;
      if (!room) return;
      if (remoteUnsafe(room)) return retreat(c);
      if (c.room.name !== room) {
        const g = remoteGoal(room, task.target);
        return go(c, g.pos, { range: g.range });
      }
      let source = t as Source | null;
      if (!source) {
        const all = c.room.find(FIND_SOURCES);
        source = all.sort((a, b) => targeting(a.id) - targeting(b.id) || c.pos.getRangeTo(a) - c.pos.getRangeTo(b))[0] ?? null;
        if (!source) return;
        task.target = source.id;
      }
      if (sourceContainer(source)) return TASKS.infinite_mine.run(c, source, task);
      const site = source.pos
        .findInRange(FIND_MY_CONSTRUCTION_SITES, 1)
        .find((s) => s.structureType === STRUCTURE_CONTAINER);
      if (!site) {
        const spawn = Game.rooms[c.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
        const spot = spawn ? pathBetween(source.pos, spawn.pos, 1).path[0] : undefined;
        if (spot && spot.roomName === room) c.room.createConstructionSite(spot.x, spot.y, STRUCTURE_CONTAINER);
      }
      if (site) {
        // Build from loot, ruins and drops in reach of the site first (faster than harvesting), else from the source.
        const perTick = c.getActiveBodyparts(WORK) * BUILD_POWER;
        if (energy(c) >= perTick) {
          if (c.build(site) === ERR_NOT_IN_RANGE) go(c, site.pos, { range: 0 });
          return;
        }
        const drop = site.pos.findInRange(FIND_DROPPED_RESOURCES, 3).find((r) => r.resourceType === RESOURCE_ENERGY);
        const loot = drop ?? findLoot(c, site.pos);
        if (loot) {
          const res = "amount" in loot ? c.pickup(loot) : c.withdraw(loot as StructureContainer, RESOURCE_ENERGY);
          if (res === ERR_NOT_IN_RANGE) go(c, loot);
          return;
        }
        if (!c.pos.isEqualTo(site.pos)) go(c, site.pos, { range: 0 });
      } else if (!c.pos.isNearTo(source)) go(c, source);
      if (c.pos.isNearTo(source)) c.harvest(source);
    },
  },
  /** Reserver: walks to the controller of `task.room` and reserves it until it dies. Goes home while the room is unsafe. */
  reserve: {
    ended: () => false,
    run: (c, _t, task) => {
      const room = task.room;
      if (!room) return;
      if (remoteUnsafe(room)) return retreat(c);
      const ctrl = c.room.name === room ? c.room.controller : undefined;
      if (!ctrl) {
        const m = Memory.remotes?.[room]?.ctrl;
        return go(c, m ? new RoomPosition(m.x, m.y, room) : new RoomPosition(25, 25, room), { range: m ? 1 : 20 });
      }
      if (!task.target) task.target = ctrl.id;
      // Someone else's reservation (an invader core's) is stripped first; ours is topped up.
      const theirs = !!ctrl.reservation && ctrl.reservation.username !== c.owner.username;
      if ((theirs ? c.attackController(ctrl) : c.reserveController(ctrl)) === ERR_NOT_IN_RANGE) go(c, ctrl);
    },
  },

  /**
   * Walk to the spawn in `target`, drop energy into a spawn or extension passed on the way, and get
   * recycled. Never ends: the creep dies. Set without a target (by hand), the closest own spawn is used.
   */
  /** Defender: fights dangerous enemies in its home room; never ends (the role recycles it once the room is at peace). */
  defend: {
    ended: () => false,
    run: (c) => defend(c),
  },
  /**
   * Remote defender: holds `task.room` against enemy creeps and the invader core (src/combat.ts). Ends once the room
   * has been clear for a while; the role then recycles it.
   */
  remote_defend: {
    ended: () => false,
    run: (c, _t, task) => {
      if (remoteDefend(c, task)) {
        const spawn = Game.rooms[c.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
        if (spawn) setTask(c, "recycle_self", spawn, { reason: "remote clear" });
      }
    },
  },
  recycle_self: {
    ended: () => false,
    run: (c, t, task) => {
      let spawn = t as StructureSpawn | null;
      if (!spawn) {
        const home = Game.rooms[c.memory.homeRoom];
        spawn = c.pos.findClosestByRange(FIND_MY_SPAWNS) ?? home?.find(FIND_MY_SPAWNS)[0] ?? null;
        if (!spawn) return;
        task.target = spawn.id;
      }
      if (energy(c) > 0) {
        const fill = claimFillTarget(c);
        if (fill && c.pos.isNearTo(fill)) c.transfer(fill, RESOURCE_ENERGY);
      }
      if (spawn.recycleCreep(c) === ERR_NOT_IN_RANGE) go(c, spawn);
    },
  },
};

/** Remote creep leaves an unsafe room: waits 5 tiles from its home spawn. */
export function retreat(c: Creep): void {
  const spawn = Game.rooms[c.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (spawn) go(c, spawn, { range: 5 });
}

// ---- work spot (build, repair) ----

/** Build and repair reach this far. */
const WORK_RANGE = 3;

/**
 * Stands where a range-3 worker is out of the way: stays on a quiet tile in range (not a road, rampart, choke or
 * tile next to busy structures; `src/parking.ts`), else walks to the nearest free one while it keeps working, else
 * just walks into range.
 */
function workFrom(c: Creep, target: { pos: RoomPosition }): void {
  const inRange = c.pos.inRangeTo(target.pos, WORK_RANGE) && c.pos.roomName === target.pos.roomName;
  if (inRange && isQuietTile(c.room, c.pos.x, c.pos.y)) return;
  const spot = workSpot(c, target.pos, WORK_RANGE);
  if (spot) go(c, spot, { range: 0 });
  else if (!inRange) go(c, target, { range: WORK_RANGE });
}

// ---- waiting replacement miner ----

/** A tile to wait on: in range 1..2 of `at`, walkable, nothing on it (no road, structure, site, creep). */
function freeWaitTile(c: Creep, x: number, y: number, at: RoomPosition): boolean {
  if (x < 1 || y < 1 || x > 48 || y > 48) return false;
  const r = Math.max(Math.abs(x - at.x), Math.abs(y - at.y));
  if (r < 1 || r > 2 || c.room.getTerrain().get(x, y) === TERRAIN_MASK_WALL) return false;
  return c.room.lookAt(x, y).every((o) => o.type === LOOK_TERRAIN || o.type === LOOK_FLAGS || (o.type === LOOK_CREEPS && o.creep!.name === c.name));
}

/** Stands still on a free tile near `at`, or walks to the closest one. */
function waitNear(c: Creep, at: RoomPosition): void {
  if (freeWaitTile(c, c.pos.x, c.pos.y, at)) return;
  let best: RoomPosition | null = null;
  let bestD = Infinity;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      const x = at.x + dx;
      const y = at.y + dy;
      const d = c.pos.getRangeTo(x, y);
      if (d < bestD && freeWaitTile(c, x, y, at)) {
        best = new RoomPosition(x, y, c.room.name);
        bestD = d;
      }
    }
  }
  if (best) go(c, best, { range: 0 });
  else if (c.pos.getRangeTo(at) > 3) go(c, at, { range: 3 });
}

// ---- upgrade standing tile ----

/** Walkable tiles next to the controller container and within range 3 of the controller (creeps ignored). */
export function upgradeStandTiles(room: Room): RoomPosition[] {
  const box = controllerContainer(room);
  const ctrl = room.controller;
  if (!box || !ctrl) return [];
  const terrain = room.getTerrain();
  const out: RoomPosition[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const x = box.pos.x + dx;
      const y = box.pos.y + dy;
      if ((!dx && !dy) || x < 1 || y < 1 || x > 48 || y > 48) continue;
      if (terrain.get(x, y) === TERRAIN_MASK_WALL || Math.max(Math.abs(x - ctrl.pos.x), Math.abs(y - ctrl.pos.y)) > 3) continue;
      const blocked = room
        .lookForAt(LOOK_STRUCTURES, x, y)
        .some((s) => !([STRUCTURE_ROAD, STRUCTURE_CONTAINER, STRUCTURE_RAMPART] as string[]).includes(s.structureType));
      if (!blocked) out.push(new RoomPosition(x, y, room.name));
    }
  }
  return out;
}

/** Free stand tile (no other creep on it, not reserved by a dedicated upgrader), next to the controller link first, then closest. */
function upgradeStand(c: Creep): RoomPosition | null {
  const reserved = new Set<string>();
  for (const o of Object.values(Game.creeps)) {
    const t = o.memory.currentTask;
    if (o.name !== c.name && t?.type === "infinite_upgrade" && t.x !== undefined && t.y !== undefined) reserved.add(`${t.x},${t.y}`);
  }
  let best: RoomPosition | null = null;
  let bestD = Infinity;
  // Tiles next to the controller link come first (RCL 5+), so upgraders refill from it too.
  const link = controllerLink(c.room);
  for (const p of upgradeStandTiles(c.room)) {
    if (reserved.has(`${p.x},${p.y}`)) continue;
    if (p.lookFor(LOOK_CREEPS).some((o) => o.name !== c.name && o.memory?.currentTask?.type === "infinite_upgrade")) continue;
    const d = c.pos.getRangeTo(p) + (link && !p.isNearTo(link) ? 100 : 0);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

// ---- delivery targets ----

type Fillable = StructureSpawn | StructureExtension | StructureTower;
function isFillable(t: unknown): t is Fillable {
  const type = (t as Structure).structureType;
  return type === STRUCTURE_SPAWN || type === STRUCTURE_EXTENSION || type === STRUCTURE_TOWER;
}

/**
 * Minimum energy a spawn or tower should hold: a spawn its full 300 (a basic creep, and it regenerates
 * only below that), a tower 500 (enough to keep firing and healing through an attack). Pure.
 */
export const EMERGENCY_MIN = { spawn: 300, tower: 500 };
export function emergencyMin(s: { structureType: string; store: { getCapacity(r: ResourceConstant): number | null } }): number {
  const cap = s.store.getCapacity(RESOURCE_ENERGY) ?? 0;
  return Math.min(cap, s.structureType === STRUCTURE_TOWER ? EMERGENCY_MIN.tower : EMERGENCY_MIN.spawn);
}

type EmergencyTarget = StructureSpawn | StructureExtension | StructureTower;

/**
 * A tower below its own minimum, or a spawn or extension (with room in it) while the spawns and extensions
 * together hold less than the spawn minimum.
 */
function belowMin(s: EmergencyTarget): boolean {
  if (s.store.getFreeCapacity(RESOURCE_ENERGY) === 0) return false;
  if (s.structureType === STRUCTURE_TOWER) return s.store[RESOURCE_ENERGY] < emergencyMin(s);
  return s.room.energyAvailable < EMERGENCY_MIN.spawn;
}

/**
 * Closest own spawn, extension or tower below its minimum that nobody is already topping up. `only: "spawn"`
 * means spawns and extensions, `"tower"` towers only.
 */
export function findEmergencyDeliver(creep: Creep, only?: "spawn" | "tower"): EmergencyTarget | null {
  const room = creep.room;
  const low = [
    ...(only === "tower" ? [] : structures<StructureSpawn>(room, STRUCTURE_SPAWN)),
    ...(only === "tower" ? [] : structures<StructureExtension>(room, STRUCTURE_EXTENSION)),
    ...(only === "spawn" ? [] : structures<StructureTower>(room, STRUCTURE_TOWER)),
  ].filter((s) => s.my && belowMin(s) && targeting(s.id) === 0);
  return creep.pos.findClosestByRange(low);
}

/** The controller container, if a full load of the creep fits (energy below capacity minus the creep's capacity). */
export function findControllerContainer(creep: Creep): StructureContainer | null {
  const box = controllerContainer(creep.room);
  return box && box.store.getFreeCapacity(RESOURCE_ENERGY) >= creep.store.getCapacity(RESOURCE_ENERGY) ? box : null;
}

/** Own storage with room (terminal later). */
export function findStorage(creep: Creep): StructureStorage | null {
  const st = creep.room.storage;
  return st?.my && st.store.getFreeCapacity(RESOURCE_ENERGY) > 0 ? st : null;
}

// ---- harvest spots ----

function harvestDone(c: Creep, source: Source): boolean {
  return source.energy === 0 || full(c);
}

/** Steps out of range 1 of `pos` (flee path), freeing the harvest tiles. */
function stepAway(c: Creep, pos: RoomPosition): void {
  // Structures and creeps block: without them the flee can pick a wall or an occupied tile and the creep never moves.
  const res = PathFinder.search(c.pos, [{ pos, range: 2 }], {
    flee: true,
    maxRooms: 1,
    plainCost: 2,
    swampCost: 10,
    roomCallback: (name) => withCreeps(name),
  });
  const next = res.path[0];
  if (next) c.move(c.pos.getDirectionTo(next));
}

/** Free tiles next to each source, deepest first (longest walk from the spawn), cached 1000 ticks (heap). */
const spotCache: Record<string, { time: number; spots: { x: number; y: number }[] }> = {};
const SPOT_TTL = 1000;

export function harvestSpots(source: Source): { x: number; y: number }[] {
  const hit = spotCache[source.id];
  if (hit && Game.time - hit.time < SPOT_TTL) return hit.spots;
  const room = source.room;
  const terrain = room.getTerrain();
  const spawn = room.find(FIND_MY_SPAWNS)[0];
  const matrix = new PathFinder.CostMatrix();
  const solid = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (s.structureType === STRUCTURE_ROAD) matrix.set(s.pos.x, s.pos.y, 1);
    else if (s.structureType !== STRUCTURE_CONTAINER && s.structureType !== STRUCTURE_RAMPART) {
      matrix.set(s.pos.x, s.pos.y, 255);
      solid.add(`${s.pos.x},${s.pos.y}`);
    }
  }
  const tiles: { x: number; y: number; d: number }[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const x = source.pos.x + dx;
      const y = source.pos.y + dy;
      if ((!dx && !dy) || terrain.get(x, y) === TERRAIN_MASK_WALL || solid.has(`${x},${y}`)) continue;
      let d = 0;
      if (spawn) {
        const res = PathFinder.search(
          spawn.pos,
          { pos: new RoomPosition(x, y, room.name), range: 0 },
          { maxRooms: 1, plainCost: 2, swampCost: 10, roomCallback: () => matrix },
        );
        d = res.incomplete ? -1 : res.cost;
      }
      if (d >= 0) tiles.push({ x, y, d });
    }
  }
  tiles.sort((a, b) => b.d - a.d);
  const spots = tiles.map(({ x, y }) => ({ x, y }));
  spotCache[source.id] = { time: Game.time, spots };
  return spots;
}

/** Tiles reserved by harvest tasks per source, this tick (heap). */
const reserved = { time: -1, bySource: new Map<string, Set<string>>() };
function reservedSpots(sourceId: string): Set<string> {
  if (reserved.time !== Game.time) {
    reserved.time = Game.time;
    reserved.bySource.clear();
    for (const c of Object.values(Game.creeps)) {
      const t = c.memory.currentTask;
      if (t?.type !== "harvest" || !t.target || t.x === undefined) continue;
      if (!reserved.bySource.has(t.target)) reserved.bySource.set(t.target, new Set());
      reserved.bySource.get(t.target)!.add(`${t.x},${t.y}`);
    }
  }
  if (!reserved.bySource.has(sourceId)) reserved.bySource.set(sourceId, new Set());
  return reserved.bySource.get(sourceId)!;
}

/** Deepest tile next to the source that no harvest task holds and no other creep stands on. */
function freeHarvestSpot(source: Source, self: string): { x: number; y: number } | null {
  const taken = reservedSpots(source.id);
  for (const s of harvestSpots(source)) {
    if (taken.has(`${s.x},${s.y}`)) continue;
    const other = source.room.lookForAt(LOOK_CREEPS, s.x, s.y)[0];
    if (other && other.name !== self && !other.memory?.currentTask) continue;
    return s;
  }
  return null;
}

/** Harvest task fields for a creep just assigned to this source: a reserved tile, or none (overflow). */
export function harvestFields(creep: Creep, source: Source): Partial<Task> {
  const spot = freeHarvestSpot(source, creep.name);
  if (!spot) return {};
  reservedSpots(source.id).add(`${spot.x},${spot.y}`);
  return { x: spot.x, y: spot.y };
}

// ---- source bookkeeping ----

/** Free walkable tiles around a source, cached in the heap (terrain never changes). */
const slotCache: Record<string, number> = {};
export function sourceSlots(source: Source): number {
  if (slotCache[source.id] !== undefined) return slotCache[source.id];
  const terrain = source.room.getTerrain();
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if ((dx || dy) && terrain.get(source.pos.x + dx, source.pos.y + dy) !== TERRAIN_MASK_WALL) n++;
    }
  }
  return (slotCache[source.id] = n);
}

/** Per tick (heap): creeps holding each task type, creeps per target, mined sources. */
const census = {
  time: -1,
  byType: new Map<string, number>(),
  byTarget: new Map<string, number>(),
  /** Creeps with a `repair` task per target: deliveries and withdrawals at a structure do not count as repairing it. */
  repairing: new Map<string, number>(),
  mined: new Set<string>(),
  planned: new Map<string, number>(),
  upgraders: new Map<string, number>(),
};
function refresh(): void {
  if (census.time === Game.time) return;
  census.time = Game.time;
  census.byType.clear();
  census.byTarget.clear();
  census.repairing.clear();
  census.mined.clear();
  census.planned.clear();
  census.upgraders.clear();
  for (const c of Object.values(Game.creeps)) {
    if (c.memory.role === "upgrader") census.upgraders.set(c.memory.homeRoom, (census.upgraders.get(c.memory.homeRoom) ?? 0) + 1);
    count(c, c.memory.currentTask, 1);
    countPlanned(c, c.memory.nextTask, 1);
  }
}
function countPlanned(c: Creep, t: Task | undefined, k: number): void {
  if (!t) return;
  const key = `${c.memory.homeRoom}:${t.type}`;
  census.planned.set(key, (census.planned.get(key) ?? 0) + k);
}

/** Sets (or clears) the creep's nextTask, keeping the planned counts of this tick right. */
export function setNext(creep: Creep, task: Task | undefined): void {
  refresh();
  countPlanned(creep, creep.memory.nextTask, -1);
  if (task) creep.memory.nextTask = task;
  else delete creep.memory.nextTask;
  countPlanned(creep, task, 1);
}

/** Creeps of this home room planning a task of this type as their nextTask. */
export function planned(room: string, type: TaskType): number {
  refresh();
  return census.planned.get(`${room}:${type}`) ?? 0;
}
function count(c: Creep, t: Task | undefined, k: number): void {
  if (!t) return;
  const key = `${c.memory.homeRoom}:${t.type}`;
  census.byType.set(key, (census.byType.get(key) ?? 0) + k);
  if (t.target) census.byTarget.set(t.target, (census.byTarget.get(t.target) ?? 0) + k);
  if (t.target && t.type === "repair") census.repairing.set(t.target, (census.repairing.get(t.target) ?? 0) + k);
  if (t.type === "infinite_mine" && t.target) census.mined.add(t.target);
}

/** Dedicated upgraders (role "upgrader") of this home room. */
export function upgraders(room: string): number {
  refresh();
  return census.upgraders.get(room) ?? 0;
}

/** Creeps of this home room holding a task of this type now. */
export function holding(room: string, type: TaskType): number {
  refresh();
  return census.byType.get(`${room}:${type}`) ?? 0;
}

/** Creeps whose task targets this id now. */
export function targeting(id: string): number {
  refresh();
  return census.byTarget.get(id) ?? 0;
}

/**
 * Creeps repairing this structure now. Repair finders use this, not `targeting`: a hauler delivering to the
 * controller container must not hide that container from repairers (it decayed away that way, 2026-12-19).
 */
export function repairing(id: string): number {
  refresh();
  return census.repairing.get(id) ?? 0;
}

/** A source with a container and a miner on it (static mining). */
export function isMined(source: Source): boolean {
  refresh();
  return census.mined.has(source.id) && !!sourceContainer(source);
}

// ---- assigning and running ----

/** Gives the creep a task and shows its bubble. Extra fields (`range`, `until`) go on the task as is. */
export function setTask(creep: Creep, type: TaskType, target: Target, extra: Partial<Task> = {}): Task {
  refresh();
  count(creep, creep.memory.currentTask, -1);
  const task: Task = { type, target: target.id as string, since: Game.time, ...extra };
  taskReplaced(creep, task);
  creep.memory.currentTask = task;
  count(creep, task, 1);
  creep.say(bubble(type), Memory.publicSay ?? false);
  return task;
}

/** Erases the creep's task: it is free again. */
export function clearTask(creep: Creep): void {
  refresh();
  count(creep, creep.memory.currentTask, -1);
  taskDone(creep);
  delete creep.memory.currentTask;
}

function targetOf(task: Task): Target | null {
  return task.target ? (Game.getObjectById(task.target as Id<Target>) as Target | null) : null;
}

/** True when the creep's task has ended (or is unknown). Does not clear it. */
export function taskEnded(creep: Creep): boolean {
  const task = creep.memory.currentTask;
  const def = task ? (TASKS as Record<string, TaskDef>)[task.type] : undefined;
  return !task || !def || def.ended(creep, targetOf(task), task);
}

/**
 * Runs one tick of the creep's task. When the task has ended, clears it and returns false: the creep is
 * free and its pool picks the next task.
 */
export function runTask(creep: Creep): boolean {
  if (taskEnded(creep)) {
    if (creep.memory.currentTask) clearTask(creep);
    return false;
  }
  const task = creep.memory.currentTask!;
  TASKS[task.type as TaskType].run(creep, targetOf(task), task);
  return true;
}

// ---- finders used by pool conditions ----

/** Closest dropped energy pile worth picking up that no other creep is already after. */
/** Closest dropped energy, tombstone or ruin still worth the trip when the creep gets there. */
export function findLoose(creep: Creep, ruins = true): Resource | Tombstone | Ruin | null {
  const room = creep.room;
  const drops = room.find(FIND_DROPPED_RESOURCES, {
    filter: (r) => r.resourceType === RESOURCE_ENERGY && worthGoing(creep, r),
  });
  const ok = (r: Tombstone | Ruin) => worthGoing(creep, r);
  const all: (Resource | Tombstone | Ruin)[] = [...drops, ...room.find(FIND_TOMBSTONES, { filter: ok })];
  if (ruins) all.push(...room.find(FIND_RUINS, { filter: ok }));
  return creep.pos.findClosestByRange(all);
}

/**
 * Closest ruin worth the trip, or unclaimed (abandoned hostile) structure with energy left after other creeps'
 * claims and no hostile rampart on it (`lootTargets`). `near`: only within range 3 of that position.
 */
export function findLoot(creep: Creep, near?: RoomPosition): Ruin | AnyStructure | null {
  const cap = creep.store.getCapacity(RESOURCE_ENERGY);
  const inReach = (p: RoomPosition) => !near || p.inRangeTo(near, 3);
  const ruins = creep.room.find(FIND_RUINS, { filter: (r) => inReach(r.pos) && worthGoing(creep, r) });
  const loot = lootTargets(creep.room).filter(
    (s) => inReach(s.pos) && ((s as AnyStoreStructure).store[RESOURCE_ENERGY] ?? 0) - targeting(s.id) * cap > 0,
  );
  return creep.pos.findClosestByRange([...ruins, ...loot]);
}

// ---- decaying energy ----

/**
 * Energy left after `ticks`: a drop loses ceil(amount / 1000) per tick; a tombstone or ruin keeps its
 * contents until `ticksToDecay`, then they drop and decay. Pure.
 */
export function projectedEnergy(amount: number, ticks: number, ticksToDecay?: number): number {
  let left = amount;
  const start = ticksToDecay === undefined ? 0 : Math.min(ticks, ticksToDecay);
  for (let t = start; t < ticks && left > 0; t++) left -= Math.ceil(left / 1000);
  return Math.max(0, left);
}

/** A pickup pays when the energy left on arrival is more than twice the tiles walked to it. */
export function pays(left: number, distance: number): boolean {
  return left > distance * 2;
}

/** Rough ticks to reach a target: range, plus 50% for terrain and detours. */
const eta = (creep: Creep, pos: RoomPosition) => Math.ceil(creep.pos.getRangeTo(pos) * 1.5);

/** A drop, tombstone or ruin still holds a meaningful amount for this creep on arrival (after others' claims). */
export function worthGoing(creep: Creep, r: Resource | Tombstone | Ruin): boolean {
  const amount = "amount" in r ? r.amount : r.store[RESOURCE_ENERGY];
  const decay = "amount" in r ? undefined : r.ticksToDecay;
  const left = projectedEnergy(amount, eta(creep, r.pos), decay) - targeting(r.id) * 50;
  return pays(Math.min(left, creep.store.getFreeCapacity(RESOURCE_ENERGY)), creep.pos.getRangeTo(r.pos));
}

/** Closest non-exhausted, not statically mined source with fewer harvesters than free tiles + 1. */
export function findHarvestSpot(creep: Creep): Source | null {
  return creep.pos.findClosestByRange(FIND_SOURCES, {
    filter: (s) => s.energy > 0 && !isMined(s) && targeting(s.id) < sourceSlots(s) + 1,
  });
}

/** Closest storage or container (not a source container while a hauler pool covers it) with energy to give. */
export function findStore(creep: Creep): StructureStorage | StructureContainer | null {
  const need = creep.store.getFreeCapacity(RESOURCE_ENERGY);
  // The controller container is the dedicated upgraders' supply, unless it backs up (1000+): then workers share it.
  const box = upgraders(creep.memory.homeRoom) > 0 ? controllerContainer(creep.room) : null;
  const skip = box && box.store[RESOURCE_ENERGY] < BACKLOG ? box.id : undefined;
  const stores = [
    ...structures<StructureStorage>(creep.room, STRUCTURE_STORAGE),
    ...structures<StructureContainer>(creep.room, STRUCTURE_CONTAINER),
  ].filter((s) => s.id !== skip && s.store[RESOURCE_ENERGY] >= Math.min(need, 100));
  return creep.pos.findClosestByRange(stores);
}

/** Containers and storage worth a hauler trip hold at least this share of its capacity (net of haulers going). */
export const HAUL_MIN_SHARE = 0.25;

/**
 * Closest container, storage or hub link (never the controller container) a hauler can fill a quarter load from, net of
 * haulers already heading there. Storage only while something needs energy, so haulers don't carry it in circles;
 * the hub link only while the controller link has no room for its next send.
 */
export function findHaulSource(creep: Creep): StructureContainer | StructureStorage | StructureLink | null {
  const room = creep.room;
  const cap = creep.store.getCapacity(RESOURCE_ENERGY);
  const ctrlBox = controllerContainer(room);
  const demand =
    room.energyAvailable < room.energyCapacityAvailable ||
    structures<StructureTower>(room, STRUCTURE_TOWER).some((t) => t.store[RESOURCE_ENERGY] < t.store.getCapacity(RESOURCE_ENERGY) * 0.8) ||
    ((room.controller?.level ?? 0) < 8 && !!ctrlBox && ctrlBox.store.getFreeCapacity(RESOURCE_ENERGY) >= cap);
  const stores: (StructureContainer | StructureStorage | StructureLink)[] = structures<StructureContainer>(room, STRUCTURE_CONTAINER).filter(
    (s) => s.id !== ctrlBox?.id,
  );
  if (demand && room.storage?.my) stores.push(room.storage);
  // The hub link gets source-link overflow once the controller link is full: haulers clear it into storage.
  const hub = hubLink(room);
  const ctrlLink = controllerLink(room);
  if (hub && (!ctrlLink || ctrlLink.store.getFreeCapacity(RESOURCE_ENERGY) < 400)) stores.push(hub);
  const ok = stores.filter((s) => s.store[RESOURCE_ENERGY] - targeting(s.id) * cap >= cap * HAUL_MIN_SHARE);
  return creep.pos.findClosestByRange(ok);
}

/** Damaged own tower or spawn, most damaged first, nobody repairing it yet. */
export function findCriticalRepair(room: Room): StructureTower | StructureSpawn | null {
  const damaged = [
    ...structures<StructureTower>(room, STRUCTURE_TOWER),
    ...structures<StructureSpawn>(room, STRUCTURE_SPAWN),
  ].filter((s) => s.my && s.hits < s.hitsMax && repairing(s.id) === 0);
  return damaged.length ? damaged.reduce((a, b) => (a.hits / a.hitsMax <= b.hits / b.hitsMax ? a : b)) : null;
}

/** Structures that lose hits on their own. Walls never decay; barrier walls are repaired by `findBarrierRepair`. */
const DECAYING = new Set<string>([STRUCTURE_ROAD, STRUCTURE_CONTAINER, STRUCTURE_RAMPART]);
/** Roads and containers are picked below this share of hits (ramparts: see `findBarrierRepair`). */
export const DECAY_REPAIR_BELOW = 0.6;
/** Below this share a road or container is about to be lost: repaired before building and barrier top-ups. */
export const DECAY_CRITICAL_BELOW = 0.25;

/** Closest damaged non-decaying structure (extensions, storage, links, ...) nobody is repairing yet. */
export function findRepair(creep: Creep): Structure | null {
  const damaged = roomStructures(creep.room).filter(
    (s) => !DECAYING.has(s.structureType) && s.structureType !== STRUCTURE_WALL && s.hits < s.hitsMax && repairing(s.id) === 0,
  );
  return creep.pos.findClosestByRange(damaged);
}

/** Closest road or container below `below` of its hits, nobody repairing it yet; repaired to full (or until the creep is empty). */
export function findDecayRepair(creep: Creep, below = DECAY_REPAIR_BELOW): { target: Structure; until: number } | null {
  const damaged = roomStructures(creep.room).filter(
    (s) =>
      DECAYING.has(s.structureType) &&
      s.structureType !== STRUCTURE_RAMPART &&
      repairing(s.id) === 0 &&
      s.hits < s.hitsMax * below,
  );
  const target = creep.pos.findClosestByRange(damaged);
  if (!target) return null;
  return { target, until: target.hitsMax };
}

/**
 * Weakest own rampart or planned wall nobody repairs yet: `critical` ones (about to be lost) first, else
 * those below `BARRIER_TOPUP_BELOW` of the RCL target. Repairs up to the target.
 */
export function findBarrierRepair(room: Room, critical: boolean): { target: Structure; until: number } | null {
  const limit = critical ? (goal: number) => Math.min(BARRIER_CRITICAL, goal) : (goal: number) => goal * BARRIER_TOPUP_BELOW;
  // Only ramparts decay, so only they are urgent; walls wait for the top-up rule.
  const b = weakestBarrier(room, limit, (s) => repairing(s.id) > 0, critical);
  return b ? { target: b.target, until: b.goal } : null;
}

/** Own (or ownerless) structures in the room. */
function roomStructures(room: Room): Structure[] {
  return room.find(FIND_STRUCTURES, { filter: (s) => !("my" in s) || (s as OwnedStructure).my });
}

/** Closest construction site of the most urgent type. */
export function findSite(creep: Creep, priority: (t: BuildableStructureConstant) => number): ConstructionSite | null {
  const sites = roomIndex(creep.room).sites;
  if (sites.length === 0) return null;
  const top = Math.min(...sites.map((s) => priority(s.structureType)));
  return creep.pos.findClosestByRange(sites.filter((s) => priority(s.structureType) === top));
}
