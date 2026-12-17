import { log } from "./core/log";

function isDangerous(c: Creep): boolean {
  return c.body.some((p) => p.type === ATTACK || p.type === RANGED_ATTACK || p.type === WORK || p.type === CLAIM);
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
