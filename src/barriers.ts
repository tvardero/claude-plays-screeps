/**
 * Barrier upkeep targets. Barriers are this bot's own ramparts and the walls it planned (leftover walls
 * from earlier owners count only where they are kept in the outer line). Hits targets rise with RCL; rampart decay (300 hits per 100
 * ticks) costs 3 energy per 100 ticks each whatever its hits, so only the build-up is a real expense.
 */
import { structures } from "./core/cache";
import { innerTiles, plannedWalls } from "./construction";

/** Hits each barrier is kept at, by RCL. Pure table. */
export const BARRIER_TARGET: Record<number, number> = {
  0: 0,
  1: 0,
  2: 5_000,
  3: 20_000,
  4: 50_000,
  5: 150_000,
  6: 500_000,
  7: 1_500_000,
  8: 3_000_000,
};
/** Above this target, keep growing only while storage holds `STORAGE_RESERVE` energy (income first). */
export const LEAN_TARGET = 150_000;
export const STORAGE_RESERVE = 50_000;
/** A rampart below this is about to be lost (fresh ramparts start at 1 hit and decay 300 per 100 ticks). Walls never decay. */
export const BARRIER_CRITICAL = 5_000;
/** Barriers are topped up once below this share of the target. */
export const BARRIER_TOPUP_BELOW = 0.75;

/** Barrier hits target for a room's RCL and storage energy. Pure. */
export function barrierTarget(rcl: number, storageEnergy: number): number {
  const base = BARRIER_TARGET[rcl] ?? 0;
  return storageEnergy >= STORAGE_RESERVE ? base : Math.min(base, LEAN_TARGET);
}

export function roomBarrierTarget(room: Room): number {
  return barrierTarget(room.controller?.my ? room.controller.level : 0, room.storage?.store[RESOURCE_ENERGY] ?? 0);
}

/** Inner lines are kept at this share of the target: they back up the outer line, not replace it. */
export const INNER_SHARE = 0.25;

/** Own ramparts and planned walls in the room (per-tick room index). */
export function barriers(room: Room): (StructureRampart | StructureWall)[] {
  const planned = plannedWalls(room.name);
  const walls = planned.size
    ? structures<StructureWall>(room, STRUCTURE_WALL).filter((w) => planned.has(`${w.pos.x},${w.pos.y}`))
    : [];
  return [...structures<StructureRampart>(room, STRUCTURE_RAMPART).filter((r) => r.my), ...walls];
}

/** Hits a barrier of this room is kept at: the room target, or `INNER_SHARE` of it on inner lines. */
export function barrierGoal(room: Room): (b: Structure) => number {
  const target = roomBarrierTarget(room);
  const inner = innerTiles(room.name);
  return (b) => (inner.has(`${b.pos.x},${b.pos.y}`) ? Math.floor(target * INNER_SHARE) : target);
}

export interface BarrierPick {
  target: StructureRampart | StructureWall;
  /** Hits this barrier is kept at (inner lines: `INNER_SHARE` of the room target). */
  goal: number;
}

/**
 * The weakest barrier whose hits are below `limit(goal)`, among those `skip` does not exclude.
 * Null when the room has no target yet (below RCL 3).
 */
export function weakestBarrier(
  room: Room,
  limit: (goal: number) => number,
  skip?: (s: Structure) => boolean,
  rampartsOnly = false,
): BarrierPick | null {
  if (roomBarrierTarget(room) <= 0) return null;
  const goalOf = barrierGoal(room);
  let best: BarrierPick | null = null;
  for (const b of barriers(room)) {
    if (rampartsOnly && b.structureType !== STRUCTURE_RAMPART) continue;
    const goal = goalOf(b);
    if (b.hits >= limit(goal) || (skip && skip(b))) continue;
    if (!best || b.hits < best.target.hits) best = { target: b, goal };
  }
  return best;
}
