import { buildBody } from "./body";
import { log } from "./core/log";

export interface RoleCounts {
  harvester: number;
  upgrader: number;
  builder: number;
}

/** Desired creeps per room. Kept deliberately simple for Stage 0. */
export function populationTargets(sources: number, constructionSites: number, rcl: number): RoleCounts {
  return {
    harvester: Math.max(2, sources * 2),
    upgrader: rcl >= 2 ? 3 : 2,
    builder: constructionSites > 0 ? 2 : 0,
  };
}

const WORKER: BodyPartConstant[] = [WORK, CARRY, MOVE];
const ORDER: (keyof RoleCounts)[] = ["harvester", "upgrader", "builder"];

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
    const want = populationTargets(
      room.find(FIND_SOURCES).length,
      room.find(FIND_MY_CONSTRUCTION_SITES).length,
      room.controller.level,
    );
    const role = ORDER.find((r) => (have[r] ?? 0) < want[r]);
    if (!role) continue;

    // With no harvesters the room must recover from whatever energy it has.
    const emergency = role === "harvester" && (have.harvester ?? 0) === 0;
    const energy = emergency ? Math.max(room.energyAvailable, 200) : room.energyCapacityAvailable;
    if (room.energyAvailable < Math.min(energy, room.energyCapacityAvailable)) continue;

    const body = buildBody(WORKER, Math.min(energy, room.energyAvailable), 5);
    if (body.length === 0) continue;
    const name = `${role[0]}${Game.time.toString(36)}`;
    const result = spawn.spawnCreep(body, name, { memory: { role, room: room.name } });
    if (result === OK) log.info("spawn", `${room.name}: ${name} (${role}, ${body.length} parts)`);
    else if (result !== ERR_NOT_ENOUGH_ENERGY) log.warn("spawn", `${room.name}: ${role} -> ${result}`);
  }
}
