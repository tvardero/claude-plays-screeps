import { safeModeTried } from "./history";
import { structures } from "./core/cache";
import { log } from "./core/log";
import { wallsToDismantle } from "./construction";
import { BARRIER_CRITICAL, BARRIER_TOPUP_BELOW, weakestBarrier } from "./barriers";
import { type Hostile, pickTarget } from "./threat";

function isDangerous(c: Creep): boolean {
  return c.body.some((p) => p.type === ATTACK || p.type === RANGED_ATTACK || p.type === WORK || p.type === CLAIM);
}

/** Ticks between nuke scans; nukes fly 50,000 ticks, so this is plenty. */
const NUKE_SCAN_INTERVAL = 100;

/** Logs incoming nukes as warnings and records them in room memory and stats for the emergency check. */
export function scanNukes(): void {
  if (Game.time % NUKE_SCAN_INTERVAL !== 0) return;
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const mem = (Memory.rooms[room.name] ??= {});
    const nukes = room.find(FIND_NUKES);
    if (nukes.length === 0) {
      delete mem.nukes;
      continue;
    }
    mem.nukes = nukes.map((n) => `${n.pos.x},${n.pos.y},${Game.time + n.timeToLand},${n.launchRoomName}`);
    for (const n of nukes) {
      log.warn(
        "defense",
        `${room.name}: NUKE from ${n.launchRoomName} lands at ${n.pos.x},${n.pos.y} on tick ${Game.time + n.timeToLand} (in ${n.timeToLand})`,
      );
    }
  }
}

/** Rooms where a dangerous hostile is present, computed once per tick. */
const attacked = { time: -1, rooms: new Map<string, boolean>() };

/** A hostile with attack, ranged, work or claim parts is in the room (cached per tick). */
export function towersUnderAttack(room: Room): boolean {
  if (attacked.time !== Game.time) {
    attacked.time = Game.time;
    attacked.rooms.clear();
  }
  let hit = attacked.rooms.get(room.name);
  if (hit === undefined) {
    hit = room.find(FIND_HOSTILE_CREEPS).some(isDangerous);
    attacked.rooms.set(room.name, hit);
  }
  return hit;
}

/** Hostile ids already reported per room, and the tick the room was first seen occupied (heap). */
const sightings: Record<string, { ids: Set<string>; since: number }> = {};

/** "2W 1C 3M" style body summary. Pure. */
export function bodySummary(body: readonly { type: string; boost?: string | number }[]): string {
  const counts = new Map<string, number>();
  let boosted = 0;
  for (const p of body) {
    counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
    if (p.boost) boosted++;
  }
  const short: Record<string, string> = {
    work: "W", carry: "C", move: "M", attack: "A", ranged_attack: "R", heal: "H", claim: "CL", tough: "T",
  };
  const parts = [...counts].map(([t, n]) => `${n}${short[t] ?? t}`).join(" ");
  return boosted ? `${parts} (${boosted} boosted)` : parts;
}

/** Logs each new hostile once as WARN (reaches the segment 92 ring), and the room clearing as INFO. */
function reportHostiles(room: Room, hostiles: Creep[]): void {
  const seen = (sightings[room.name] ??= { ids: new Set(), since: Game.time });
  if (hostiles.length === 0) {
    if (seen.ids.size > 0) log.info("defense", `${room.name}: clear of hostiles after ${Game.time - seen.since} ticks`);
    seen.ids.clear();
    return;
  }
  if (seen.ids.size === 0) seen.since = Game.time;
  const fresh = hostiles.filter((h) => !seen.ids.has(h.id));
  if (fresh.length === 0) return;
  for (const h of fresh) seen.ids.add(h.id);
  const lines = fresh.map((h) => `${h.owner.username} [${bodySummary(h.body)}] at ${h.pos.x},${h.pos.y}`);
  log.warn("defense", `${room.name}: hostile ${lines.join("; ")}`);
}

/** Towers repair barriers outside fights only this close (output falls with range: 800 at 5, 200 at 20). */
const BARRIER_REPAIR_RANGE = 10;
/** Energy share a tower keeps before upkeep: the rest of the energy is the reserve for a fight. */
const UPKEEP_SHARE = 0.5;
const BARRIER_UPKEEP_SHARE = 0.7;
/** During a fight with nothing worth shooting, towers repair the weakest barrier while above this. */
const SIEGE_RESERVE = 300;

function toHostile(c: Creep): Hostile {
  return { id: c.id, x: c.pos.x, y: c.pos.y, hits: c.hits, body: c.body };
}

/**
 * Removes leftover walls in no barrier line with `destroy()` (allowed for any structure in an owned room;
 * no creep time, no energy back; refused while hostiles are in the room). Every 100 ticks.
 */
export function clearStrayWalls(): void {
  if (Game.time % 100 !== 50) return;
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my || room.find(FIND_HOSTILE_CREEPS).length > 0) continue;
    for (const w of wallsToDismantle(room)) {
      const res = w.destroy();
      log.info("defense", `${room.name}: destroyed stray wall at ${w.pos.x},${w.pos.y} -> ${res}`);
    }
  }
}

/** Towers focus fire, heal and repair; safe mode as the last resort. */
export function runDefense(): void {
  for (const room of Object.values(Game.rooms)) {
    const ctrl = room.controller;
    if (!ctrl?.my) continue;

    const hostiles = room.find(FIND_HOSTILE_CREEPS);
    reportHostiles(room, hostiles);
    const towers = structures<StructureTower>(room, STRUCTURE_TOWER).filter(
      (t) => t.my && t.store[RESOURCE_ENERGY] >= TOWER_ENERGY_COST,
    );
    const threats = hostiles.filter(isDangerous);
    const share = (t: StructureTower) => t.store[RESOURCE_ENERGY] / t.store.getCapacity(RESOURCE_ENERGY);

    let target: Creep | null = null;
    if (hostiles.length > 0 && towers.length > 0) {
      const shootHarmless = towers.every((t) => share(t) > UPKEEP_SHARE);
      const pick = pickTarget(towers.map((t) => ({ x: t.pos.x, y: t.pos.y })), hostiles.map(toHostile), shootHarmless);
      target = pick ? (hostiles.find((h) => h.id === pick.id) ?? null) : null;
      if (!target && threats.length > 0 && Game.time % 20 === 0) {
        log.warn("defense", `${room.name}: holding fire, ${threats.length} threats out-heal the towers`);
      }
    }

    const hurt = room.find(FIND_MY_CREEPS, { filter: (c) => c.hits < c.hitsMax });
    for (const tower of towers) {
      if (target) {
        tower.attack(target);
        continue;
      }
      const patient = tower.pos.findClosestByRange(hurt);
      if (patient) {
        tower.heal(patient);
        continue;
      }
      if (threats.length > 0) {
        // Under siege with nothing worth shooting: hold the line where it is weakest.
        const weak = tower.store[RESOURCE_ENERGY] > SIEGE_RESERVE ? weakestBarrier(room, (g) => g) : null;
        if (weak) tower.repair(weak.target);
        continue;
      }
      if (share(tower) <= UPKEEP_SHARE) continue;
      const damaged = tower.pos.findClosestByRange(FIND_STRUCTURES, {
        filter: (s) =>
          s.hits < s.hitsMax * 0.75 && s.structureType !== STRUCTURE_WALL && s.structureType !== STRUCTURE_RAMPART,
      });
      if (damaged) {
        tower.repair(damaged);
        continue;
      }
      // Barriers about to be lost at any range; top-ups only close by, where tower repair is efficient.
      const critical = weakestBarrier(room, (g) => Math.min(BARRIER_CRITICAL, g), undefined, true);
      if (critical) {
        tower.repair(critical.target);
        continue;
      }
      if (share(tower) <= BARRIER_UPKEEP_SHARE) continue;
      const near = weakestBarrier(
        room,
        (g) => g * BARRIER_TOPUP_BELOW,
        (s) => s.pos.getRangeTo(tower) > BARRIER_REPAIR_RANGE,
      );
      if (near) tower.repair(near.target);
    }

    if (threats.length === 0 || ctrl.safeMode || !ctrl.safeModeAvailable || ctrl.safeModeCooldown) continue;
    const critical = room.find(FIND_MY_STRUCTURES, {
      filter: (s) => (s.structureType === STRUCTURE_SPAWN || s.structureType === STRUCTURE_TOWER) && s.hits < s.hitsMax,
    });
    // Towers cope when they have energy and something dangerous they can out-damage.
    const towersCanCope = towers.length > 0 && target !== null && isDangerous(target);
    if (critical.length > 0 && !towersCanCope) {
      const result = ctrl.activateSafeMode();
      log.warn("defense", `${room.name}: safe mode activation -> ${result} (${threats.length} threats)`);
      safeModeTried(room.name, result, `${threats.length} threats, ${critical.length} damaged spawn/tower`);
    }
  }
}
