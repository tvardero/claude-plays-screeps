import { roomIndex, structures } from "../core/cache";
import { go } from "../core/move";
import { controllerContainer, controllerLink } from "./logistics";
import { buildPriority } from "../construction/layout";

export { cleanTraffic, go } from "../core/move";

export const TASK_ICONS: Record<string, string> = {
  harvest: "⛏",
  mine: "⛏",
  deliver: "🚚",
  haul: "📥",
  build: "🔨",
  repair: "🔧",
  upgrade: "⚡",
  stock: "📦",
  pickup: "🫳",
  take: "🔋",
  idle: "💤",
  wait: "⏳",
  recycle: "♻",
};

/** Bubble text: emoji plus task name, cut to say()'s 10-character limit. */
export function bubble(name: string): string {
  const icon = TASK_ICONS[name];
  return (icon ? `${icon} ${name}` : name).slice(0, 10);
}

/** Records the creep's current task and shows a speech bubble only when it changes. */
export function task(creep: Creep, name: string): void {
  if (creep.memory.task === name) return;
  creep.memory.task = name;
  creep.say(bubble(name), Memory.publicSay ?? false);
}

/** Toggles `working` when the creep runs empty or fills up. */
export function updateWorking(creep: Creep): boolean {
  if (creep.memory.working && creep.store[RESOURCE_ENERGY] === 0) creep.memory.working = false;
  if (!creep.memory.working && creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0) creep.memory.working = true;
  return creep.memory.working ?? false;
}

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

/**
 * Picks a source for a harvesting worker: the one with the lowest load per (free tiles + 1), so a source
 * with 1 free tile gets 1 harvester plus 1 waiting nearby. Miners and haulers do not count (miners use their own tile).
 */
export function assignSource(creep: Creep): Source | null {
  if (creep.memory.sourceId) {
    const src = Game.getObjectById(creep.memory.sourceId);
    if (src) return src;
  }
  const sources = creep.room.find(FIND_SOURCES);
  if (sources.length === 0) return null;
  const load = new Map<string, number>();
  for (const c of Object.values(Game.creeps)) {
    if (c.memory.sourceId && c.memory.role !== "miner" && c.memory.role !== "hauler") {
      load.set(c.memory.sourceId, (load.get(c.memory.sourceId) ?? 0) + 1);
    }
  }
  // Free tiles + 1: one spare worker waits nearby so mining never pauses.
  const ratio = (s: Source) => (load.get(s.id) ?? 0) / (sourceSlots(s) + 1);
  const best = sources.reduce((a, b) => (ratio(a) <= ratio(b) ? a : b));
  creep.memory.sourceId = best.id;
  return best;
}

export function harvest(creep: Creep): void {
  const source = assignSource(creep);
  if (!source) return;
  if (creep.pos.isNearTo(source)) {
    task(creep, "harvest");
    creep.harvest(source);
    return;
  }
  // Every free tile is taken: wait 2 tiles away (off the access tiles) and step in when one opens.
  const full = source.pos.findInRange(FIND_CREEPS, 1).length >= sourceSlots(source);
  if (full) {
    task(creep, "wait");
    if (!creep.pos.inRangeTo(source, 2)) go(creep, source, { range: 2 });
    return;
  }
  task(creep, "harvest");
  go(creep, source);
}

/** Gets energy from dropped piles, containers or storage, falling back to harvesting. */
export function collectEnergy(creep: Creep, nearController = false): void {
  const need = creep.store.getFreeCapacity(RESOURCE_ENERGY);
  const ctrl = creep.room.controller;
  if (nearController && ctrl) {
    // Upgraders drink from the controller link or container first, so they barely walk.
    const local = [controllerLink(creep.room), controllerContainer(creep.room)].find(
      (s): s is StructureLink | StructureContainer => !!s && s.store[RESOURCE_ENERGY] >= Math.min(need, 50),
    );
    if (local) {
      task(creep, "take");
      if (creep.withdraw(local, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, local);
      return;
    }
  }
  const dropped = creep.pos.findClosestByRange(FIND_DROPPED_RESOURCES, {
    filter: (r) => r.resourceType === RESOURCE_ENERGY && r.amount >= Math.min(50, need),
  });
  if (dropped) {
    task(creep, "pickup");
    if (creep.pickup(dropped) === ERR_NOT_IN_RANGE) go(creep, dropped);
    return;
  }
  const stores = [
    ...structures<StructureContainer>(creep.room, STRUCTURE_CONTAINER),
    ...structures<StructureStorage>(creep.room, STRUCTURE_STORAGE),
  ].filter((s) => s.store[RESOURCE_ENERGY] >= need);
  const store = creep.pos.findClosestByRange(stores);
  if (store) {
    task(creep, "take");
    if (creep.withdraw(store, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, store);
    return;
  }
  harvest(creep);
}

/** Drops energy into the controller container if it has room, so upgraders can stay put. */
export function fillControllerContainer(creep: Creep): boolean {
  const ctrl = creep.room.controller;
  if (!ctrl?.my) return false;
  const box = controllerContainer(creep.room);
  if (!box || box.store.getFreeCapacity(RESOURCE_ENERGY) === 0) return false;
  task(creep, "stock");
  if (creep.transfer(box, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, box);
  return true;
}

export function upgrade(creep: Creep): void {
  const ctrl = creep.room.controller;
  task(creep, "upgrade");
  if (ctrl && creep.upgradeController(ctrl) === ERR_NOT_IN_RANGE) go(creep, ctrl, { range: 3 });
}

/** Builds the highest-priority site (extensions before containers before roads), nearest first. */
export function build(creep: Creep): boolean {
  const sites = roomIndex(creep.room).sites;
  if (sites.length === 0) return false;
  const top = Math.min(...sites.map((s) => buildPriority(s.structureType)));
  const site = creep.pos.findClosestByRange(sites.filter((s) => buildPriority(s.structureType) === top));
  if (!site) return false;
  task(creep, "build");
  if (creep.build(site) === ERR_NOT_IN_RANGE) go(creep, site, { range: 3 });
  return true;
}

/** Structures below this share of max hits get repaired by builders (walls/ramparts excluded). */
const REPAIR_BELOW = 0.6;

/** Repairs the most damaged road or container. Returns false when nothing needs it. */
export function repair(creep: Creep): boolean {
  const damaged = [
    ...structures(creep.room, STRUCTURE_ROAD),
    ...structures(creep.room, STRUCTURE_CONTAINER),
  ].filter((s) => s.hits < s.hitsMax * REPAIR_BELOW);
  if (damaged.length === 0) return false;
  const target = damaged.reduce((a, b) => (a.hits / a.hitsMax <= b.hits / b.hitsMax ? a : b));
  task(creep, "repair");
  if (creep.repair(target) === ERR_NOT_IN_RANGE) go(creep, target, { range: 3 });
  return true;
}
