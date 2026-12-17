import { bodyCost, workerBody } from "./body";
import { openTiles } from "./construction/layout";
import { log } from "./core/log";

export interface RoleCounts {
  harvester: number;
  upgrader: number;
  builder: number;
}

export interface RoomCensus {
  /** Free tiles around each source. */
  sourceSlots: number[];
  /** Energy still needed to finish all construction sites. */
  buildRemaining: number;
  rcl: number;
  /** WORK parts on a full-budget worker body. */
  workPerCreep: number;
}

/** Desired creeps per room; fewer, bigger creeps as the energy budget grows. */
export function populationTargets(c: RoomCensus): RoleCounts {
  const work = Math.max(1, c.workPerCreep);
  // A source gives 10 energy/tick (5 WORK). Workers spend about half their time walking,
  // so aim for ~8 WORK per source, limited by the tiles around it and 3 creeps.
  const perSource = Math.ceil(8 / work);
  const harvester = Math.max(
    2,
    c.sourceSlots.reduce((sum, slots) => sum + Math.min(perSource, slots, 3), 0),
  );
  const upgrader = c.rcl < 2 ? 2 : work >= 4 ? 2 : 3;
  const builder = c.buildRemaining <= 0 ? 0 : c.buildRemaining > 5000 && work < 4 ? 2 : 1;
  return { harvester, upgrader, builder };
}

const ORDER: (keyof RoleCounts)[] = ["harvester", "upgrader", "builder"];
const slotCache: Record<string, number[]> = {};

function census(room: Room): RoomCensus {
  const terrain = room.getTerrain();
  const sourceSlots = (slotCache[room.name] ??= room
    .find(FIND_SOURCES)
    .map((s) => openTiles(s.pos, (x, y) => terrain.get(x, y) === TERRAIN_MASK_WALL)));
  const buildRemaining = room
    .find(FIND_MY_CONSTRUCTION_SITES)
    .reduce((sum, s) => sum + s.progressTotal - s.progress, 0);
  const workPerCreep = workerBody(room.energyCapacityAvailable).filter((p) => p === WORK).length;
  return { sourceSlots, buildRemaining, rcl: room.controller?.level ?? 0, workPerCreep };
}

export function runSpawning(): void {
  const counts: Record<string, Partial<RoleCounts>> = {};
  for (const creep of Object.values(Game.creeps)) {
    const room = (counts[creep.memory.room] ??= {});
    const role = creep.memory.role as keyof RoleCounts;
    room[role] = (room[role] ?? 0) + 1;
  }

  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const spawn = room.find(FIND_MY_SPAWNS).find((s) => !s.spawning);
    if (!spawn) continue;

    const have = counts[room.name] ?? {};
    const want = populationTargets(census(room));
    const role = ORDER.find((r) => (have[r] ?? 0) < want[r]);
    if (!role) continue;

    // With no harvesters the room must recover from whatever energy it has.
    const emergency = role === "harvester" && (have.harvester ?? 0) === 0;
    const budget = emergency ? Math.max(room.energyAvailable, 200) : room.energyCapacityAvailable;
    if (room.energyAvailable < Math.min(budget, room.energyCapacityAvailable)) continue;

    const body = workerBody(Math.min(budget, room.energyAvailable));
    if (body.length === 0) continue;
    const name = `${role[0]}${Game.time.toString(36)}`;
    const result = spawn.spawnCreep(body, name, { memory: { role, room: room.name } });
    if (result === OK) log.info("spawn", `${room.name}: ${name} (${role}, ${body.length} parts, ${bodyCost(body)})`);
    else if (result !== ERR_NOT_ENOUGH_ENERGY) log.warn("spawn", `${room.name}: ${role} -> ${result}`);
  }
}
