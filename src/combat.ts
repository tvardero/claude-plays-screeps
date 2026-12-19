/**
 * Defender behavior (the `defend` task): fight dangerous enemies in the home room from my ramparts where one is
 * close to the target, chase otherwise. Target: the towers' focus-fire pick, else the closest dangerous enemy.
 */
import { structures } from "./core/cache";
import { go } from "./core/move";
import { roomThreat } from "./defense";
import { forceOf, range } from "./threat";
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

/** A remote defender heads home to be recycled once its room has been clear this long. */
export const REMOTE_CLEAR_TICKS = 50;

/**
 * Target order for a remote defender among enemies: most healing, then most damage, then closest. Pure.
 */
export function remoteTargetKey(e: { heal: number; dps: number; range: number }): number[] {
  return [-e.heal, -e.dps, e.range];
}

/**
 * One tick of a remote defender (the `remote_defend` task): walks to `task.room`, fights its enemy creeps (healers
 * first, then damage dealers), then the invader core. Melee when adjacent, else heals itself when hurt (attack and
 * heal share a pipeline); ranged or mass attack every tick. True once the room has been clear for
 * `REMOTE_CLEAR_TICKS` (the role then recycles it).
 */
export function remoteDefend(creep: Creep, task: CreepTask): boolean {
  const room = task.room;
  if (!room) return true;
  if (creep.room.name !== room) {
    go(creep, new RoomPosition(25, 25, room), { range: 20 });
    if (creep.hits < creep.hitsMax && creep.getActiveBodyparts(HEAL) > 0) creep.heal(creep);
    return false;
  }
  const allies = Memory.allies ?? [];
  const enemies = creep.room.find(FIND_HOSTILE_CREEPS).filter((h) => !allies.includes(h.owner.username));
  const armed = enemies.filter((e) => {
    const f = forceOf(e.body);
    return f.dps > 0 || f.heal > 0;
  });
  const core = armed.length === 0 ? creep.room.find(FIND_HOSTILE_STRUCTURES).find((s) => s.structureType === STRUCTURE_INVADER_CORE) : undefined;
  if (armed.length === 0 && !core) {
    task.clear ??= Game.time;
    if (creep.hits < creep.hitsMax && creep.getActiveBodyparts(HEAL) > 0) creep.heal(creep);
    return Game.time - task.clear >= REMOTE_CLEAR_TICKS;
  }
  delete task.clear;

  let target: Creep | StructureInvaderCore | undefined = core;
  let bestKey: number[] = [];
  for (const e of armed) {
    const f = forceOf(e.body);
    const key = remoteTargetKey({ heal: f.heal, dps: f.dps, range: creep.pos.getRangeTo(e) });
    if (!target || less(key, bestKey)) {
      target = e;
      bestKey = key;
    }
  }
  if (!target) return false;
  const melee = creep.getActiveBodyparts(ATTACK) > 0;
  go(creep, target, { range: melee ? 1 : 3 });

  const adjacent = melee ? [target, ...armed].find((e) => creep.pos.isNearTo(e)) : undefined;
  if (adjacent) creep.attack(adjacent);
  else if (creep.hits < creep.hitsMax && creep.getActiveBodyparts(HEAL) > 0) creep.heal(creep);
  if (creep.getActiveBodyparts(RANGED_ATTACK) > 0) {
    const inReach: (Creep | StructureInvaderCore)[] = armed.filter((e) => creep.pos.inRangeTo(e, 3));
    if (core && creep.pos.inRangeTo(core, 3)) inReach.push(core);
    if (inReach.length > 0) {
      if (preferMass(armed.filter((e) => creep.pos.inRangeTo(e, 3)).map((e) => creep.pos.getRangeTo(e)))) creep.rangedMassAttack();
      else creep.rangedAttack(inReach.includes(target) ? target : inReach[0]);
    }
  }
  return false;
}

function less(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
