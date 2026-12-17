import { buildPriority } from "../construction/layout";

const PATH_STYLE: PolyStyle = { stroke: "#ffffff", opacity: 0.25, lineStyle: "dashed" };

/** Ticks without moving before a creep repaths around other creeps. */
const STUCK_TICKS = 2;
const lastPos: Record<string, { x: number; y: number; stuck: number }> = {};

/**
 * moveTo with long path reuse that ignores creeps, and repaths around them once stuck.
 * Draws the path when `Memory.visualizePaths` is on (off by default, costs CPU).
 */
export function go(creep: Creep, target: RoomPosition | { pos: RoomPosition }, opts: MoveToOpts = {}): void {
  const last = (lastPos[creep.name] ??= { x: -1, y: -1, stuck: 0 });
  if (creep.fatigue === 0 && last.x === creep.pos.x && last.y === creep.pos.y) last.stuck++;
  else if (last.x !== creep.pos.x || last.y !== creep.pos.y) last.stuck = 0;
  last.x = creep.pos.x;
  last.y = creep.pos.y;
  const stuck = last.stuck >= STUCK_TICKS;
  const final: MoveToOpts = { reusePath: 20, ignoreCreeps: !stuck, ...opts };
  if (stuck) {
    final.reusePath = 0;
    final.ignoreCreeps = false;
  }
  if (Memory.visualizePaths) final.visualizePathStyle = PATH_STYLE;
  creep.moveTo(target, final);
}

/** Drops traffic state of dead creeps. */
export function cleanTraffic(): void {
  for (const name in lastPos) if (!(name in Game.creeps)) delete lastPos[name];
}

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
  task(creep, "harvest");
  if (creep.harvest(source) === ERR_NOT_IN_RANGE) go(creep, source);
}

/** Gets energy from dropped piles, containers or storage, falling back to harvesting. */
export function collectEnergy(creep: Creep, nearController = false): void {
  const need = creep.store.getFreeCapacity(RESOURCE_ENERGY);
  const ctrl = creep.room.controller;
  if (nearController && ctrl) {
    // Upgraders drink from the controller link or container first, so they barely walk.
    const local = ctrl.pos.findInRange(FIND_STRUCTURES, 4, {
      filter: (s) =>
        (s.structureType === STRUCTURE_LINK || s.structureType === STRUCTURE_CONTAINER) &&
        (s as StructureLink | StructureContainer).store[RESOURCE_ENERGY] >= Math.min(need, 50),
    })[0] as StructureLink | StructureContainer | undefined;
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
  const store = creep.pos.findClosestByRange(FIND_STRUCTURES, {
    filter: (s) =>
      (s.structureType === STRUCTURE_CONTAINER || s.structureType === STRUCTURE_STORAGE) &&
      s.store[RESOURCE_ENERGY] >= need,
  }) as StructureContainer | StructureStorage | null;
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
  const box = ctrl.pos.findInRange(FIND_STRUCTURES, 3, {
    filter: (s) => s.structureType === STRUCTURE_CONTAINER && s.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
  })[0];
  if (!box) return false;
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
  const sites = creep.room.find(FIND_MY_CONSTRUCTION_SITES);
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
  const damaged = creep.room.find(FIND_STRUCTURES, {
    filter: (s) =>
      (s.structureType === STRUCTURE_ROAD || s.structureType === STRUCTURE_CONTAINER) &&
      s.hits < s.hitsMax * REPAIR_BELOW,
  });
  if (damaged.length === 0) return false;
  const target = damaged.reduce((a, b) => (a.hits / a.hitsMax <= b.hits / b.hitsMax ? a : b));
  task(creep, "repair");
  if (creep.repair(target) === ERR_NOT_IN_RANGE) go(creep, target, { range: 3 });
  return true;
}
