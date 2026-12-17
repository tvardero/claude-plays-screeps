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
  const all = creep.room.find(FIND_MY_STRUCTURES, {
    filter: (s): s is Fillable =>
      s.structureType === STRUCTURE_SPAWN || s.structureType === STRUCTURE_EXTENSION || s.structureType === STRUCTURE_TOWER,
  });
  const needy = all.filter((s) => needsEnergy(s) > 0);
  const core = needy.filter((s) => s.structureType !== STRUCTURE_TOWER);
  const target = creep.pos.findClosestByRange(core.length > 0 ? core : needy);
  if (target) claims.amounts.set(target.id, claimed(target.id) + creep.store[RESOURCE_ENERGY]);
  return target;
}

/** Container within range 1 of the source, if built. */
export function sourceContainer(source: Source): StructureContainer | undefined {
  return source.pos.findInRange(FIND_STRUCTURES, 1, {
    filter: (s): s is StructureContainer => s.structureType === STRUCTURE_CONTAINER,
  })[0] as StructureContainer | undefined;
}

/** Container near the controller, if built. */
export function controllerContainer(room: Room): StructureContainer | undefined {
  const ctrl = room.controller;
  if (!ctrl) return undefined;
  return ctrl.pos.findInRange(FIND_STRUCTURES, 3, {
    filter: (s): s is StructureContainer => s.structureType === STRUCTURE_CONTAINER,
  })[0] as StructureContainer | undefined;
}

/** Link next to a position (for miners and upgraders). */
export function linkNear(pos: RoomPosition, range: number): StructureLink | undefined {
  return pos.findInRange(FIND_MY_STRUCTURES, range, {
    filter: (s): s is StructureLink => s.structureType === STRUCTURE_LINK,
  })[0] as StructureLink | undefined;
}
