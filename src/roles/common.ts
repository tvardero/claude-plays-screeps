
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

/** Records a simple task (miners, haulers, recycling) and shows a speech bubble only when it changes. */
export function task(creep: Creep, name: string): void {
  if (creep.memory.task?.type === name) return;
  creep.memory.task = { type: name, state: { since: Game.time } };
  creep.say(bubble(name), Memory.publicSay ?? false);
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
