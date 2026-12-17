import { bodyCost, carryNeeded, haulerBody, minerBody, workerBody } from "./body";
import { openTiles } from "./construction/layout";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { sourceContainer } from "./roles/logistics";

export type Role = "harvester" | "upgrader" | "builder" | "miner" | "hauler";

export interface SourceInfo {
  id: string;
  /** Free tiles around the source. */
  slots: number;
  /** Path length from the spawn. */
  distance: number;
  container: boolean;
  /** Up-to-date miners that will live long enough to not need a replacement yet. */
  miners: number;
  /** Up-to-date haulers. */
  haulers: number;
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
  sourceId?: string;
  cost: number;
}

/** A body is outdated once the room can afford one at least twice as expensive. */
export const OUTDATED_RATIO = 0.5;

export function isOutdated(cost: number, fullCost: number): boolean {
  return cost < fullCost * OUTDATED_RATIO;
}

export interface SpawnRequest {
  role: Role;
  sourceId?: string;
  body: BodyPartConstant[];
  /** Spawn now with what is there instead of waiting for full capacity. */
  emergency: boolean;
}

const isStatic = (c: RoomCensus, s: SourceInfo) => c.staticMining && s.container && s.miners > 0;

export function haulersWanted(c: RoomCensus, s: SourceInfo): number {
  const perHauler = Math.min(16, Math.floor(c.capacity / 100));
  return Math.min(3, Math.ceil(carryNeeded(s.distance) / Math.max(1, perHauler)));
}

/** Desired generic workers per room; fewer, bigger creeps as the energy budget grows. */
export function workerTargets(c: RoomCensus): { harvester: number; upgrader: number; builder: number } {
  const work = Math.max(1, workerBody(c.capacity).filter((p) => p === WORK).length);
  // A source gives 10 energy/tick (5 WORK). Workers spend about half their time walking,
  // so aim for ~8 WORK per source, limited by the tiles around it and 3 creeps.
  const perSource = Math.ceil(8 / work);
  const manual = c.sources.filter((s) => !isStatic(c, s));
  let harvester = manual.reduce((sum, s) => sum + Math.min(perSource, s.slots, 3), 0);
  if (manual.length === c.sources.length) harvester = Math.max(2, harvester);
  let upgrader = c.rcl < 2 ? 2 : work >= 4 ? 2 : 3;
  if (c.storedEnergy > 50000) upgrader++;
  if (c.storedEnergy > 200000) upgrader++;
  const builder =
    c.buildRemaining > 0 ? (c.buildRemaining > 5000 && work < 4 ? 2 : 1) : c.repairNeeded ? 1 : 0;
  return { harvester, upgrader, builder };
}

/**
 * An outdated creep to recycle, once enough up-to-date creeps of its role exist without it.
 * Never during recovery, and never below a role's target. Pure.
 */
export function chooseRecycle(c: RoomCensus): string | null {
  if (c.counts.harvester + c.counts.hauler === 0) return null;
  const req = nextSpawn(c);
  if (req?.emergency) return null;
  const want = workerTargets(c);
  const byCost = [...c.outdated].sort((a, b) => a.cost - b.cost);
  for (const o of byCost) {
    if (o.role === "harvester" || o.role === "upgrader" || o.role === "builder") {
      // Replacement spawned: up-to-date creeps alone meet the target.
      if (c.fresh[o.role] >= want[o.role] && c.fresh[o.role] > 0) return o.name;
      continue;
    }
    const src = c.sources.find((s) => s.id === o.sourceId);
    if (!src) continue;
    if (o.role === "miner" && src.miners > 0) return o.name;
    if (o.role === "hauler" && src.haulers > 0 && src.haulers >= haulersWanted(c, src)) return o.name;
  }
  return null;
}

/** What to spawn next, in priority order: recovery, miners, haulers, harvesters, upgraders, builders. Pure. */
export function nextSpawn(c: RoomCensus): SpawnRequest | null {
  const n = c.counts;
  const anyMiner = c.sources.some((s) => s.miners > 0);
  if (n.harvester === 0 && n.hauler === 0) {
    if (anyMiner && c.staticMining) {
      const s = c.sources.find((x) => x.miners > 0)!;
      return { role: "hauler", sourceId: s.id, body: haulerBody(Math.max(c.available, 100)), emergency: true };
    }
    return { role: "harvester", body: workerBody(Math.max(c.available, 200)), emergency: true };
  }
  if (c.staticMining) {
    const needMiner = c.sources.find((s) => s.container && s.miners === 0);
    if (needMiner) return { role: "miner", sourceId: needMiner.id, body: minerBody(c.capacity), emergency: false };
    const needHauler = c.sources.find((s) => s.miners > 0 && s.haulers < haulersWanted(c, s));
    if (needHauler) {
      const body = haulerBody(c.capacity, carryNeeded(needHauler.distance));
      return { role: "hauler", sourceId: needHauler.id, body, emergency: needHauler.haulers === 0 && n.harvester === 0 };
    }
  }
  const want = workerTargets(c);
  for (const role of ["harvester", "upgrader", "builder"] as const) {
    if (c.fresh[role] < want[role]) return { role, body: workerBody(c.capacity), emergency: false };
  }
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
  const fullCost = (role: Role, sourceId?: string): number => {
    if (role === "miner") return bodyCost(minerBody(capacity));
    if (role === "hauler") {
      const d = statics.find((s) => s.id === sourceId)?.distance ?? 10;
      return bodyCost(haulerBody(capacity, carryNeeded(d)));
    }
    return bodyCost(workerBody(capacity));
  };
  const counts: Record<Role, number> = { harvester: 0, upgrader: 0, builder: 0, miner: 0, hauler: 0 };
  const fresh: Record<Role, number> = { ...counts };
  const outdated: OutdatedCreep[] = [];
  const active = creeps.filter((c) => !c.memory.recycle);
  const freshCreeps: Creep[] = [];
  for (const c of active) {
    const role = c.memory.role as Role;
    if (!(role in counts)) continue;
    counts[role]++;
    const cost = bodyCost(c.body.map((p) => p.type));
    if (!c.spawning && isOutdated(cost, fullCost(role, c.memory.sourceId))) {
      outdated.push({ name: c.name, role, sourceId: c.memory.sourceId, cost });
    } else {
      fresh[role]++;
      freshCreeps.push(c);
    }
  }
  const sources = statics.map((s): SourceInfo => {
    const src = Game.getObjectById(s.id);
    const mine = freshCreeps.filter((c) => c.memory.sourceId === s.id);
    return {
      id: s.id,
      slots: s.slots,
      distance: s.distance,
      container: !!src && !!sourceContainer(src),
      miners: mine.filter(
        (c) => c.memory.role === "miner" && (c.ticksToLive === undefined || c.ticksToLive > s.distance + 20),
      ).length,
      haulers: mine.filter((c) => c.memory.role === "hauler").length,
    };
  });
  const buildRemaining = room
    .find(FIND_MY_CONSTRUCTION_SITES)
    .reduce((sum, s) => sum + s.progressTotal - s.progress, 0);
  const repairNeeded =
    room.find(FIND_STRUCTURES, {
      filter: (s) =>
        (s.structureType === STRUCTURE_ROAD || s.structureType === STRUCTURE_CONTAINER) && s.hits < s.hitsMax * 0.5,
    }).length > 0;
  return {
    rcl: room.controller?.level ?? 0,
    capacity: room.energyCapacityAvailable,
    available: room.energyAvailable,
    staticMining: isEnabled(room, "staticMining"),
    sources,
    buildRemaining,
    repairNeeded,
    storedEnergy: room.storage?.store[RESOURCE_ENERGY] ?? 0,
    counts,
    fresh,
    outdated,
  };
}

export function runSpawning(): void {
  const byRoom: Record<string, Creep[]> = {};
  for (const creep of Object.values(Game.creeps)) (byRoom[creep.memory.room] ??= []).push(creep);

  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const spawn = room.find(FIND_MY_SPAWNS).find((s) => !s.spawning);
    if (!spawn) continue;

    const creeps = byRoom[room.name] ?? [];
    const info = census(room, spawn, creeps);
    if (!creeps.some((c) => c.memory.recycle)) {
      const victim = chooseRecycle(info);
      if (victim) {
        Memory.creeps[victim].recycle = true;
        log.info("spawn", `${room.name}: recycling outdated ${victim}`);
      }
    }
    const req = nextSpawn(info);
    if (!req || req.body.length === 0) continue;
    const cost = bodyCost(req.body);
    if (room.energyAvailable < cost) continue;
    if (!req.emergency && room.energyAvailable < Math.min(cost, room.energyCapacityAvailable)) continue;

    const name = `${req.role[0]}${Game.time.toString(36)}`;
    const memory: CreepMemory = { role: req.role, room: room.name };
    if (req.sourceId) memory.sourceId = req.sourceId as Id<Source>;
    const result = spawn.spawnCreep(req.body, name, { memory });
    if (result === OK) {
      log.info("spawn", `${room.name}: ${name} (${req.role}, ${req.body.length} parts, ${cost}${req.emergency ? ", emergency" : ""})`);
    } else if (result !== ERR_NOT_ENOUGH_ENERGY) log.warn("spawn", `${room.name}: ${req.role} -> ${result}`);
  }
}
