import { bodyCost, carryNeeded, defenderBody, haulerBody, minerBody, upgraderBody, workerBody } from "./body";
import { roomThreat } from "./defense";
import { defenderDamage, defendersWanted, type ThreatInfo } from "./threat";
import { openTiles } from "./construction/layout";
import { isCriticalRoom, mayRun, noteShed, roomsByImportance } from "./core/budget";
import { roomIndex, structures } from "./core/cache";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { STORAGE_RESERVE } from "./barriers";
import { BACKLOG, controllerContainer, sourceContainer, sourceLink } from "./roles/logistics";
import { upgradeStandTiles } from "./tasks";
import { nextRemoteSpawn, type RemoteRole } from "./remote";
import { raidSpawn } from "./raid";

export type Role = "worker" | "miner" | "hauler" | "upgrader" | "defender";

export interface SourceInfo {
  id: string;
  /** Free tiles around the source. */
  slots: number;
  /** Path length from the spawn. */
  distance: number;
  container: boolean;
  /** Up-to-date miners (mine task on this source) that will live long enough to not need a replacement yet. */
  miners: number;
  /** Energy waiting in the source container (0 without one). */
  stored: number;
  /** A source link next to the container: the miner sends energy by link, haulers only clear a backlog. */
  link?: boolean;
}

export interface RoomCensus {
  rcl: number;
  capacity: number;
  available: number;
  staticMining: boolean;
  sources: SourceInfo[];
  /** Energy still needed to finish all construction sites. */
  buildRemaining: number;
  repairNeeded: boolean;
  storedEnergy: number;
  /** Energy in the controller container (0 without one). */
  controllerStored: number;
  /** Stand tiles next to the controller container in upgrade range (0 without the container). */
  upgradeSlots: number;
  /** Dedicated upgraders that will live long enough to not need a replacement yet. */
  upgraders: number;
  /** Dedicated upgraders still spawning or walking to their stand tile. */
  upgradersSettling: number;
  /** Up-to-date haulers in the room (haulers are a room pool, not bound to sources). */
  haulers: number;
  /** This tick's threat (from the defense process); none when it did not run. */
  threat?: ThreatInfo;
  /** All creeps per role, except ones being recycled. */
  counts: Record<Role, number>;
  /** Creeps per role whose body is not outdated for the current energy capacity. */
  fresh: Record<Role, number>;
  /** Outdated creeps (body cost under half of what the room can now afford). */
  outdated: OutdatedCreep[];
}

export interface OutdatedCreep {
  name: string;
  role: Role;
  /** Miners: the source of their mine task. */
  sourceId?: string;
  cost: number;
}

/** A body is outdated once the room can afford one at least twice as expensive. */
export const OUTDATED_RATIO = 0.5;

export function isOutdated(cost: number, fullCost: number): boolean {
  return cost < fullCost * OUTDATED_RATIO;
}

export interface SpawnRequest {
  role: Role | RemoteRole | "raider";
  /** The creep's first task (remote roles). */
  task?: CreepTask;
  /** Miners: source for their never-ending mine task. */
  sourceId?: string;
  body: BodyPartConstant[];
  /** Spawn now with what is there instead of waiting for full capacity. */
  emergency: boolean;
}

const isStatic = (c: RoomCensus, s: SourceInfo) => c.staticMining && s.container && s.miners > 0;

export { BACKLOG };

export function haulersWanted(c: RoomCensus, s: SourceInfo): number {
  const perHauler = Math.min(16, Math.floor(c.capacity / 100));
  // Distance is from the spawn, but haulers also feed the controller container: a backlog adds a hauler.
  const backlog = s.stored >= BACKLOG ? 1 : 0;
  if (s.link) return backlog;
  return Math.min(3, Math.ceil(carryNeeded(s.distance) / Math.max(1, perHauler)) + backlog);
}

/** Haulers the room pool needs: the sum over statically mined sources. */
export function roomHaulersWanted(c: RoomCensus): number {
  return c.sources.filter((s) => s.miners > 0).reduce((sum, s) => sum + haulersWanted(c, s), 0);
}

/** Largest CARRY need among mined sources, to size a pool hauler. */
function maxCarry(c: RoomCensus): number {
  return Math.max(1, ...c.sources.filter((s) => s.miners > 0).map((s) => carryNeeded(s.distance)));
}

/** Dedicated upgraders run once the controller container exists and haulers keep it filled. */
export function dedicatedUpgrading(c: RoomCensus): boolean {
  return c.upgradeSlots > 0 && c.haulers > 0;
}

/** Most dedicated upgraders: one per free stand tile, 1 at RCL 8. */
function upgraderCap(c: RoomCensus): number {
  return c.rcl >= 8 ? 1 : c.upgradeSlots;
}

/**
 * Extra workers that upgrade surplus energy while every stand tile has a dedicated upgrader and the controller
 * container still backs up (below RCL 8): one, and one more while every mined source container also backs up. Pure.
 */
export function surplusUpgradeWorkers(c: RoomCensus): number {
  if (c.rcl >= 8) return 0;
  const fromStorage = storageUpgradeWorkers(c.storedEnergy);
  if (c.controllerStored < BACKLOG || c.upgraders < upgraderCap(c)) return fromStorage;
  const mined = c.sources.filter((s) => s.miners > 0);
  return (mined.length > 0 && mined.every((s) => s.stored >= BACKLOG) ? 2 : 1) + fromStorage;
}

/**
 * Workers that spend storage surplus on upgrading (they gather from storage, upgrade is their last spend rule):
 * one from `STORAGE_RESERVE` (barriers grow past their lean target only above it), one more per 50k, at most 3. Pure.
 */
export function storageUpgradeWorkers(stored: number): number {
  return Math.max(0, Math.min(3, Math.floor((stored - STORAGE_RESERVE) / 50_000) + 1));
}

/**
 * Dedicated upgraders wanted: the first as soon as dedicated upgrading starts, one more each time the
 * controller container still backs up (1000+) after the others settled on their tiles, up to the free stand
 * tiles (1 at RCL 8, where upgrading caps at 15 energy/tick). Pure.
 */
export function upgraderNeeded(c: RoomCensus): boolean {
  if (!dedicatedUpgrading(c)) return false;
  if (c.upgraders >= upgraderCap(c)) return false;
  return c.upgraders === 0 || (c.controllerStored >= BACKLOG && c.upgradersSettling === 0);
}

/** Largest useful WORK count for a dedicated upgrader: 15 at RCL 8 (the controller's cap). */
export function upgraderMaxWork(rcl: number): number {
  return rcl >= 8 ? CONTROLLER_MAX_UPGRADE_PER_TICK : MAX_CREEP_SIZE;
}

/**
 * Desired workers per room (the pool; tasks are assigned in src/pools.ts). Sized as the sum of what used to be
 * harvesters (capped by free tiles per unmined source), upgraders and builders.
 */
export function workerTarget(c: RoomCensus): number {
  const work = Math.max(1, workerBody(c.capacity).filter((p) => p === WORK).length);
  // A source gives 10 energy/tick (5 WORK). Workers spend about half their time walking,
  // so aim for ~8 WORK per source, limited by the free tiles around it + 1 spare that waits nearby.
  const perSource = Math.ceil(8 / work);
  const manual = c.sources.filter((s) => !isStatic(c, s));
  let harvest = manual.reduce((sum, s) => sum + Math.min(perSource, s.slots + 1), 0);
  if (manual.length === c.sources.length) harvest = Math.max(2, harvest);
  const build = c.buildRemaining > 0 ? (c.buildRemaining > 5000 && work < 4 ? 2 : 1) : c.repairNeeded ? 1 : 0;
  // Dedicated upgraders take over upgrading: workers only harvest, build and repair (at least 1 stays).
  if (dedicatedUpgrading(c)) return Math.max(1, harvest + build) + surplusUpgradeWorkers(c);
  let upgrade = c.rcl < 2 ? 2 : work >= 4 ? 2 : 3;
  upgrade += storageUpgradeWorkers(c.storedEnergy);
  if (c.controllerStored >= BACKLOG) upgrade++;
  return harvest + upgrade + build;
}

/**
 * An outdated creep to recycle, once enough up-to-date creeps of its role exist without it.
 * Never during recovery, and never below a role's target. Pure.
 */
export function chooseRecycle(c: RoomCensus): string | null {
  if (c.counts.worker + c.counts.hauler === 0) return null;
  const req = nextSpawn(c);
  if (req?.emergency) return null;
  const want = workerTarget(c);
  const byCost = [...c.outdated].sort((a, b) => a.cost - b.cost);
  for (const o of byCost) {
    if (o.role === "worker") {
      // Replacement spawned: up-to-date workers alone meet the target.
      if (c.fresh.worker >= want && c.fresh.worker > 0) return o.name;
      continue;
    }
    if (o.role === "hauler") {
      if (c.haulers > 0 && c.haulers >= roomHaulersWanted(c)) return o.name;
      continue;
    }
    const src = c.sources.find((s) => s.id === o.sourceId);
    if (o.role === "miner" && src && src.miners > 0) return o.name;
  }
  return null;
}

/**
 * A miner with fewer ticks to live than this is replaced ahead of time: spawn time (3 ticks per part),
 * walk from the spawn, and a margin for waiting on full energy. Pure.
 */
export function minerLead(distance: number, parts: number): number {
  return parts * 3 + distance + 50;
}

/** What to spawn next, in priority order: recovery, defenders, miners, haulers, workers, upgraders. Pure. */
export function nextSpawn(c: RoomCensus): SpawnRequest | null {
  const n = c.counts;
  const anyMiner = c.sources.some((s) => s.miners > 0);
  if (n.worker === 0 && n.hauler === 0) {
    if (anyMiner && c.staticMining) {
      return { role: "hauler", body: haulerBody(Math.max(c.available, 100)), emergency: true };
    }
    return { role: "worker", body: workerBody(Math.max(c.available, 200)), emergency: true };
  }
  const defenders = n.defender ?? 0;
  if (c.threat && defenders < defendersWanted(c.threat, defenderDamage(defenderBody(c.capacity)))) {
    // The first defender goes out with what is there once half the capacity is filled.
    const emergency = defenders === 0 && c.available >= c.capacity / 2;
    return { role: "defender", body: defenderBody(emergency ? c.available : c.capacity), emergency };
  }
  if (c.staticMining) {
    const needMiner = c.sources.find((s) => s.container && s.miners === 0);
    if (needMiner) return { role: "miner", sourceId: needMiner.id, body: minerBody(c.capacity), emergency: false };
    if (c.haulers < roomHaulersWanted(c)) {
      const body = haulerBody(c.capacity, maxCarry(c));
      return { role: "hauler", body, emergency: c.haulers === 0 && n.worker === 0 };
    }
  }
  if (c.fresh.worker < workerTarget(c)) return { role: "worker", body: workerBody(c.capacity), emergency: false };
  if (upgraderNeeded(c)) return { role: "upgrader", body: upgraderBody(c.capacity, upgraderMaxWork(c.rcl)), emergency: false };
  return null;
}

interface SourceStatic {
  id: Id<Source>;
  slots: number;
  distance: number;
}
const sourceCache: Record<string, SourceStatic[]> = {};

function staticSources(room: Room, spawn: StructureSpawn): SourceStatic[] {
  return (sourceCache[room.name] ??= room.find(FIND_SOURCES).map((s) => {
    const terrain = room.getTerrain();
    const path = PathFinder.search(spawn.pos, { pos: s.pos, range: 1 }, { maxRooms: 1, swampCost: 5 });
    return {
      id: s.id,
      slots: openTiles(s.pos, (x, y) => terrain.get(x, y) === TERRAIN_MASK_WALL),
      distance: path.path.length,
    };
  }));
}

function census(room: Room, spawn: StructureSpawn, creeps: Creep[]): RoomCensus {
  const statics = staticSources(room, spawn);
  const capacity = room.energyCapacityAvailable;
  const longest = Math.max(10, ...statics.map((s) => s.distance));
  const fullCost = (role: Role): number => {
    if (role === "miner") return bodyCost(minerBody(capacity));
    if (role === "hauler") return bodyCost(haulerBody(capacity, carryNeeded(longest)));
    if (role === "upgrader") return bodyCost(upgraderBody(capacity, upgraderMaxWork(room.controller?.level ?? 0)));
    if (role === "defender") return bodyCost(defenderBody(capacity));
    return bodyCost(workerBody(capacity));
  };
  const counts: Record<Role, number> = { worker: 0, miner: 0, hauler: 0, upgrader: 0, defender: 0 };
  const fresh: Record<Role, number> = { ...counts };
  const outdated: OutdatedCreep[] = [];
  const active = creeps.filter((c) => c.memory.currentTask?.type !== "recycle_self");
  const freshCreeps: Creep[] = [];
  for (const c of active) {
    const role = c.memory.role as Role;
    if (!(role in counts)) continue;
    counts[role]++;
    const cost = bodyCost(c.body.map((p) => p.type));
    if (!c.spawning && isOutdated(cost, fullCost(role))) {
      outdated.push({ name: c.name, role, sourceId: role === "miner" ? c.memory.currentTask?.target : undefined, cost });
    } else {
      fresh[role]++;
      freshCreeps.push(c);
    }
  }
  const sources = statics.map((s): SourceInfo => {
    const src = Game.getObjectById(s.id);
    return {
      id: s.id,
      slots: s.slots,
      distance: s.distance,
      container: !!src && !!sourceContainer(src),
      stored: (src && sourceContainer(src)?.store[RESOURCE_ENERGY]) || 0,
      link: !!src && !!sourceLink(src),
      miners: freshCreeps.filter(
        (c) =>
          c.memory.role === "miner" &&
          c.memory.currentTask?.target === s.id &&
          (c.ticksToLive === undefined || c.ticksToLive > minerLead(s.distance, minerBody(capacity).length)),
      ).length,
    };
  });
  const ups = active.filter((c) => c.memory.role === "upgrader");
  const upgraders = ups.filter((c) => c.ticksToLive === undefined || c.ticksToLive > c.body.length * 3 + 50).length;
  const upgradersSettling = ups.filter((c) => {
    const t = c.memory.currentTask;
    return c.spawning || !t || t.x === undefined || c.pos.x !== t.x || c.pos.y !== t.y;
  }).length;
  const buildRemaining = roomIndex(room)
    .sites.reduce((sum, s) => sum + s.progressTotal - s.progress, 0);
  const repairNeeded = [...structures(room, STRUCTURE_ROAD), ...structures(room, STRUCTURE_CONTAINER)].some(
    (s) => s.hits < s.hitsMax * 0.5,
  );
  return {
    rcl: room.controller?.level ?? 0,
    capacity: room.energyCapacityAvailable,
    available: room.energyAvailable,
    staticMining: isEnabled(room, "staticMining"),
    sources,
    buildRemaining,
    repairNeeded,
    storedEnergy: room.storage?.store[RESOURCE_ENERGY] ?? 0,
    controllerStored: controllerContainer(room)?.store[RESOURCE_ENERGY] ?? 0,
    upgradeSlots: upgradeStandTiles(room).length,
    upgraders,
    upgradersSettling,
    haulers: fresh.hauler,
    threat: roomThreat(room.name),
    counts,
    fresh,
    outdated,
  };
}

export function runSpawning(): void {
  const byRoom: Record<string, Creep[]> = {};
  for (const creep of Object.values(Game.creeps)) (byRoom[creep.memory.homeRoom] ??= []).push(creep);

  for (const room of roomsByImportance()) {
    if (!room.controller?.my) continue;
    if (!mayRun(isCriticalRoom(room.name))) {
      noteShed("rooms");
      continue;
    }
    const spawn = room.find(FIND_MY_SPAWNS).find((s) => !s.spawning);
    if (!spawn) continue;

    const creeps = byRoom[room.name] ?? [];
    const info = census(room, spawn, creeps);
    if (!creeps.some((c) => c.memory.currentTask?.type === "recycle_self")) {
      const victim = chooseRecycle(info);
      if (victim) {
        Memory.creeps[victim].currentTask = { type: "recycle_self", target: spawn.id, since: Game.time, reason: "outdated" };
        delete Memory.creeps[victim].nextTask;
        log.info("spawn", `${room.name}: recycling outdated ${victim}`);
      }
    }
    let req: SpawnRequest | null = nextSpawn(info);
    // Remote creeps come after everything the home room needs, before extra dedicated upgraders.
    if ((!req || req.role === "upgrader") && !info.threat?.dangerous) {
      const remote = nextRemoteSpawn(room.name, creeps, room.energyCapacityAvailable);
      if (remote) req = { ...remote, emergency: false };
    }
    // Raiders (manual Memory.raid) only when the home room and its remotes have what they need.
    if ((!req || req.role === "upgrader") && !info.threat) {
      const raid = raidSpawn(room.name, room.energyCapacityAvailable);
      if (raid) req = { ...raid, emergency: false };
    }
    if (!req || req.body.length === 0) continue;
    const cost = bodyCost(req.body);
    if (room.energyAvailable < cost) continue;
    // Normal spawns wait until the spawn and every extension are full; emergencies use what is there.
    if (!req.emergency && room.energyAvailable < room.energyCapacityAvailable) continue;

    const prefix: Record<string, string> = { remote_miner: "rm", remote_hauler: "rh", reserver: "rv", remote_defender: "rd", raider: "x" };
    const name = `${prefix[req.role] ?? req.role[0]}${Game.time.toString(36)}`;
    const memory: CreepMemory = { role: req.role, homeRoom: room.name };
    if (req.role === "miner" && req.sourceId) memory.currentTask = { type: "infinite_mine", target: req.sourceId, since: Game.time, reason: "spawn" };
    if (req.role === "defender" && room.controller) memory.currentTask = { type: "defend", target: room.controller.id, since: Game.time, reason: "spawn" };
    if (req.role === "upgrader" && room.controller) memory.currentTask = { type: "infinite_upgrade", target: room.controller.id, since: Game.time, reason: "spawn" };
    if (req.task) memory.currentTask = req.task;
    const result = spawn.spawnCreep(req.body, name, { memory });
    if (result === OK) {
      log.info("spawn", `${room.name}: ${name} (${req.role}, ${req.body.length} parts, ${cost}${req.emergency ? ", emergency" : ""})`);
    } else if (result !== ERR_NOT_ENOUGH_ENERGY) log.warn("spawn", `${room.name}: ${req.role} -> ${result}`);
  }
}
