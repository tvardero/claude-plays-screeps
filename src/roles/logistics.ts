import { byId, roomLandmarks, structures } from "../core/cache";
import { inDefense } from "../defense";

/**
 * Request-based delivery with sticky claims: a carrier keeps its fill target (heap, per creep) until the
 * target is full or the carrier is empty, and its load counts against that target for everyone else.
 * Claims are rebuilt once per tick from the sticky map, so decisions do not depend on creep order.
 */
type Fillable = StructureSpawn | StructureExtension | StructureTower;

/** creep name -> claimed target id. */
const sticky: Record<string, Id<Fillable>> = {};
const claims = { time: -1, amounts: new Map<string, number>() };

function rebuildClaims(): void {
  if (claims.time === Game.time) return;
  claims.time = Game.time;
  claims.amounts.clear();
  for (const [name, id] of Object.entries(sticky)) {
    const c = Game.creeps[name];
    if (!c || c.store[RESOURCE_ENERGY] === 0) {
      delete sticky[name];
      continue;
    }
    claims.amounts.set(id, (claims.amounts.get(id) ?? 0) + c.store[RESOURCE_ENERGY]);
  }
}

/** Towers are topped up only below this share, so they do not soak up every trip (filled to the brim during an attack). */
const TOWER_REFILL = 0.8;

/** Energy a structure still needs after other carriers' claims (`self` excluded). */
export function needsEnergy(s: Fillable, self?: Creep): number {
  rebuildClaims();
  if (
    s.structureType === STRUCTURE_TOWER &&
    !inDefense(s.room) &&
    s.store[RESOURCE_ENERGY] >= s.store.getCapacity(RESOURCE_ENERGY) * TOWER_REFILL
  ) {
    return 0;
  }
  const mine = self && sticky[self.name] === s.id ? self.store[RESOURCE_ENERGY] : 0;
  return s.store.getFreeCapacity(RESOURCE_ENERGY) - ((claims.amounts.get(s.id) ?? 0) - mine);
}

/** The creep's claimed fill target, kept while it needs energy; else the closest spawn/extension, then tower (`only` narrows the kinds; `peek` looks without claiming). */
export function claimFillTarget(creep: Creep, only?: (s: Fillable) => boolean, peek = false): Fillable | null {
  rebuildClaims();
  const kept = sticky[creep.name] ? Game.getObjectById(sticky[creep.name]) : null;
  if (kept && needsEnergy(kept, creep) > 0 && (!only || only(kept))) return kept;
  if (kept && !peek) release(creep, kept.id);
  const room = creep.room;
  const core = [
    ...structures<StructureSpawn>(room, STRUCTURE_SPAWN),
    ...structures<StructureExtension>(room, STRUCTURE_EXTENSION),
  ].filter((s) => s.my && needsEnergy(s) > 0 && (!only || only(s)));
  const towers = structures<StructureTower>(room, STRUCTURE_TOWER).filter((s) => s.my && needsEnergy(s) > 0 && (!only || only(s)));
  const pool: Fillable[] = core.length > 0 ? core : towers;
  const target = creep.pos.findClosestByRange(pool);
  if (target && !peek) {
    sticky[creep.name] = target.id;
    claims.amounts.set(target.id, (claims.amounts.get(target.id) ?? 0) + creep.store[RESOURCE_ENERGY]);
  }
  return target;
}

function release(creep: Creep, id: string): void {
  delete sticky[creep.name];
  claims.amounts.set(id, Math.max(0, (claims.amounts.get(id) ?? 0) - creep.store[RESOURCE_ENERGY]));
}

/** Container next to the source, if built (cached id). */
export function sourceContainer(source: Source): StructureContainer | null {
  return byId(roomLandmarks(source.room).sourceContainers[source.id]);
}

/** Container near the controller, if built (cached id). */
/** Energy left in a container that shows its haulers or upgraders cannot keep up (container holds 2000). */
export const BACKLOG = 1000;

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

/** Link next to storage (RCL 6+), if built (cached id). */
export function hubLink(room: Room): StructureLink | null {
  return byId(roomLandmarks(room).hubLink);
}
