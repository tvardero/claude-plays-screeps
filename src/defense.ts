import { log } from "./core/log";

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

/** Towers shoot hostiles, heal and repair; safe mode as the last resort. */
export function runDefense(): void {
  for (const room of Object.values(Game.rooms)) {
    const ctrl = room.controller;
    if (!ctrl?.my) continue;

    const hostiles = room.find(FIND_HOSTILE_CREEPS);
    const towers = room.find(FIND_MY_STRUCTURES, {
      filter: (s): s is StructureTower => s.structureType === STRUCTURE_TOWER,
    });

    for (const tower of towers) {
      const target = tower.pos.findClosestByRange(hostiles);
      if (target) {
        tower.attack(target);
        continue;
      }
      const hurt = tower.pos.findClosestByRange(FIND_MY_CREEPS, { filter: (c) => c.hits < c.hitsMax });
      if (hurt) {
        tower.heal(hurt);
        continue;
      }
      if (tower.store[RESOURCE_ENERGY] > tower.store.getCapacity(RESOURCE_ENERGY) * 0.5) {
        const damaged = tower.pos.findClosestByRange(FIND_STRUCTURES, {
          filter: (s) =>
            s.hits < s.hitsMax * 0.75 && s.structureType !== STRUCTURE_WALL && s.structureType !== STRUCTURE_RAMPART,
        });
        if (damaged) tower.repair(damaged);
      }
    }

    const threats = hostiles.filter(isDangerous);
    if (threats.length === 0 || ctrl.safeMode || !ctrl.safeModeAvailable || ctrl.safeModeCooldown) continue;
    const critical = room.find(FIND_MY_STRUCTURES, {
      filter: (s) => (s.structureType === STRUCTURE_SPAWN || s.structureType === STRUCTURE_TOWER) && s.hits < s.hitsMax,
    });
    const towersCanCope = towers.length > 0 && towers.some((t) => t.store[RESOURCE_ENERGY] >= TOWER_ENERGY_COST);
    if (critical.length > 0 && !towersCanCope) {
      const result = ctrl.activateSafeMode();
      log.warn("defense", `${room.name}: safe mode activation -> ${result} (${threats.length} threats)`);
    }
  }
}
