import { byId, roomLandmarks, structures } from "../core/cache";

/**
 * Request-based delivery: structures that need energy are claimed by one carrier at a time,
 * so several creeps do not race to the same extension. Claims live for one tick in the heap.
 */
type Fillable = StructureSpawn | StructureExtension | StructureTower;

const claims = { time: -1, amounts: new Map<string, number>() };

function claimed(id: string): number {
  if (claims.time !== Game.time) {
    claims.time = Game.time;
    claims.amounts.clear();
  }
  return claims.amounts.get(id) ?? 0;
}

/** Towers are topped up only below this share, so they do not soak up every trip. */
const TOWER_REFILL = 0.8;

export function needsEnergy(s: Fillable): number {
  const free = s.store.getFreeCapacity(RESOURCE_ENERGY);
  if (s.structureType === STRUCTURE_TOWER && s.store[RESOURCE_ENERGY] >= s.store.getCapacity(RESOURCE_ENERGY) * TOWER_REFILL) {
    return 0;
  }
  return free - claimed(s.id);
}

/** Closest spawn or extension needing energy, else a tower; claims the creep's load on it. */
export function claimFillTarget(creep: Creep): Fillable | null {
  const room = creep.room;
  const core = [
    ...structures<StructureSpawn>(room, STRUCTURE_SPAWN),
    ...structures<StructureExtension>(room, STRUCTURE_EXTENSION),
  ].filter((s) => s.my && needsEnergy(s) > 0);
  const towers = structures<StructureTower>(room, STRUCTURE_TOWER).filter((s) => s.my && needsEnergy(s) > 0);
  const pool: Fillable[] = core.length > 0 ? core : towers;
  const target = creep.pos.findClosestByRange(pool);
  if (target) claims.amounts.set(target.id, claimed(target.id) + creep.store[RESOURCE_ENERGY]);
  return target;
}

/** Container next to the source, if built (cached id). */
export function sourceContainer(source: Source): StructureContainer | null {
  return byId(roomLandmarks(source.room).sourceContainers[source.id]);
}

/** Container near the controller, if built (cached id). */
export function controllerContainer(room: Room): StructureContainer | null {
  return byId(roomLandmarks(room).controllerContainer);
}

/** Link next to the source, if built (cached id). */
export function sourceLink(source: Source): StructureLink | null {
  return byId(roomLandmarks(source.room).sourceLinks[source.id]);
}

export function controllerLink(room: Room): StructureLink | null {
  return byId(roomLandmarks(room).controllerLink);
}
