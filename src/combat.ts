/**
 * Defender behavior (the `defend` task): fight dangerous enemies in the home room from my ramparts where one is
 * close to the target, chase otherwise. Target: the towers' focus-fire pick, else the closest dangerous enemy.
 */
import { structures } from "./core/cache";
import { go } from "./core/move";
import { roomThreat } from "./defense";
import { range } from "./threat";
import type { Point } from "./construction/layout";

/** A rampart this close to the target is worth standing on instead of chasing (ranged reach). */
export const HUG_RANGE = 3;
/** rangedMassAttack damage by range (1, 2, 3). */
const MASS = [0, 10, 4, 1];

/**
 * Rampart to fight from: the free one closest to the target, ties to the one closest to the creep; only if it is
 * within HUG_RANGE of the target. Null: chase. Pure.
 */
export function pickRampart(spots: readonly Point[], target: Point, self: Point): Point | null {
  let best: Point | null = null;
  let bestKey: [number, number] = [Infinity, Infinity];
  for (const s of spots) {
    const key: [number, number] = [range(s, target), range(s, self)];
    if (key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
      best = s;
      bestKey = key;
    }
  }
  return best && bestKey[0] <= HUG_RANGE ? best : null;
}

/** rangedMassAttack beats a single rangedAttack (10) when the summed mass damage is higher. Pure. */
export function preferMass(ranges: readonly number[]): boolean {
  return ranges.reduce((sum, r) => sum + (MASS[r] ?? 0), 0) > 10;
}

/** My ramparts a creep can stand on (no other obstacle structure under them), per room per tick. */
const spotCache: Record<string, { time: number; spots: Point[] }> = {};
function rampartSpots(room: Room): Point[] {
  const hit = spotCache[room.name];
  if (hit && hit.time === Game.time) return hit.spots;
  const spots: Point[] = [];
  for (const r of structures<StructureRampart>(room, STRUCTURE_RAMPART)) {
    if (!r.my) continue;
    const blocked = r.pos
      .lookFor(LOOK_STRUCTURES)
      .some((s) => s.structureType !== STRUCTURE_RAMPART && s.structureType !== STRUCTURE_ROAD && s.structureType !== STRUCTURE_CONTAINER);
    if (!blocked) spots.push({ x: r.pos.x, y: r.pos.y });
  }
  spotCache[room.name] = { time: Game.time, spots };
  return spots;
}

/** One tick of a defender. */
export function defend(creep: Creep): void {
  const home = Game.rooms[creep.memory.homeRoom];
  if (!home) return;
  if (creep.room.name !== home.name) {
    if (home.controller) go(creep, home.controller, { range: 3 });
    return;
  }
  const threat = roomThreat(home.name);
  const enemies = (threat?.ids ?? [])
    .map((id) => Game.getObjectById(id as Id<Creep>))
    .filter((e): e is Creep => !!e && e.room.name === home.name);
  if (enemies.length === 0) {
    // Wait near the spawn (stays on a rampart it already holds).
    const spawn = home.find(FIND_MY_SPAWNS)[0];
    const onRampart = rampartSpots(home).some((s) => s.x === creep.pos.x && s.y === creep.pos.y);
    if (spawn && !onRampart) go(creep, spawn, { range: 3 });
    return;
  }
  const target = enemies.find((e) => e.id === threat?.focus) ?? creep.pos.findClosestByRange(enemies) ?? enemies[0];

  // Move: to the rampart nearest the target, else close in.
  const others = new Set(home.find(FIND_CREEPS).filter((c) => c.name !== creep.name).map((c) => c.pos.x * 50 + c.pos.y));
  const free = rampartSpots(home).filter((s) => !others.has(s.x * 50 + s.y));
  const spot = pickRampart(free, target.pos, creep.pos);
  if (spot) {
    if (creep.pos.x !== spot.x || creep.pos.y !== spot.y) go(creep, new RoomPosition(spot.x, spot.y, home.name), { range: 0 });
  } else go(creep, target, { range: 1 });

  // Melee: the target if adjacent, else the weakest adjacent enemy.
  if (creep.getActiveBodyparts(ATTACK) > 0) {
    const adjacent = enemies.filter((e) => creep.pos.isNearTo(e));
    const hit = adjacent.includes(target) ? target : adjacent.sort((a, b) => a.hits - b.hits)[0];
    if (hit) creep.attack(hit);
  }
  // Ranged: mass attack when it does more, else the target or the weakest in reach.
  if (creep.getActiveBodyparts(RANGED_ATTACK) > 0) {
    const inReach = enemies.filter((e) => creep.pos.inRangeTo(e, 3));
    if (inReach.length > 0) {
      if (preferMass(inReach.map((e) => creep.pos.getRangeTo(e)))) creep.rangedMassAttack();
      else creep.rangedAttack(inReach.includes(target) ? target : inReach.sort((a, b) => a.hits - b.hits)[0]);
    }
  }
}
