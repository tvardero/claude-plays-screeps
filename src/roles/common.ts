/** Toggles `working` when the creep runs empty or fills up. */
export function updateWorking(creep: Creep): boolean {
  if (creep.memory.working && creep.store[RESOURCE_ENERGY] === 0) creep.memory.working = false;
  if (!creep.memory.working && creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0) creep.memory.working = true;
  return creep.memory.working ?? false;
}

/** Picks the source with the fewest assigned creeps. */
export function assignSource(creep: Creep): Source | null {
  if (creep.memory.sourceId) {
    const src = Game.getObjectById(creep.memory.sourceId);
    if (src) return src;
  }
  const sources = creep.room.find(FIND_SOURCES);
  if (sources.length === 0) return null;
  const load = new Map<string, number>();
  for (const c of Object.values(Game.creeps)) {
    if (c.memory.sourceId) load.set(c.memory.sourceId, (load.get(c.memory.sourceId) ?? 0) + 1);
  }
  const best = sources.reduce((a, b) => ((load.get(a.id) ?? 0) <= (load.get(b.id) ?? 0) ? a : b));
  creep.memory.sourceId = best.id;
  return best;
}

export function harvest(creep: Creep): void {
  const source = assignSource(creep);
  if (!source) return;
  if (creep.harvest(source) === ERR_NOT_IN_RANGE) creep.moveTo(source, { reusePath: 10 });
}

/** Gets energy from dropped piles, containers or storage, falling back to harvesting. */
export function collectEnergy(creep: Creep): void {
  const need = creep.store.getFreeCapacity(RESOURCE_ENERGY);
  const dropped = creep.pos.findClosestByRange(FIND_DROPPED_RESOURCES, {
    filter: (r) => r.resourceType === RESOURCE_ENERGY && r.amount >= Math.min(50, need),
  });
  if (dropped) {
    if (creep.pickup(dropped) === ERR_NOT_IN_RANGE) creep.moveTo(dropped, { reusePath: 10 });
    return;
  }
  const store = creep.pos.findClosestByRange(FIND_STRUCTURES, {
    filter: (s) =>
      (s.structureType === STRUCTURE_CONTAINER || s.structureType === STRUCTURE_STORAGE) &&
      s.store[RESOURCE_ENERGY] >= need,
  }) as StructureContainer | StructureStorage | null;
  if (store) {
    if (creep.withdraw(store, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) creep.moveTo(store, { reusePath: 10 });
    return;
  }
  harvest(creep);
}

export function upgrade(creep: Creep): void {
  const ctrl = creep.room.controller;
  if (ctrl && creep.upgradeController(ctrl) === ERR_NOT_IN_RANGE) creep.moveTo(ctrl, { reusePath: 10, range: 3 });
}

export function build(creep: Creep): boolean {
  const site = creep.pos.findClosestByRange(FIND_MY_CONSTRUCTION_SITES);
  if (!site) return false;
  if (creep.build(site) === ERR_NOT_IN_RANGE) creep.moveTo(site, { reusePath: 10, range: 3 });
  return true;
}
