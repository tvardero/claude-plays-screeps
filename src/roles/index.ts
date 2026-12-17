import { describeError, log } from "../core/log";
import { build, collectEnergy, fillControllerContainer, go, harvest, task, updateWorking, upgrade } from "./common";

type Role = (creep: Creep) => void;

const harvester: Role = (creep) => {
  if (!updateWorking(creep)) return harvest(creep);
  const target = creep.pos.findClosestByRange(FIND_MY_STRUCTURES, {
    filter: (s) =>
      (s.structureType === STRUCTURE_SPAWN ||
        s.structureType === STRUCTURE_EXTENSION ||
        s.structureType === STRUCTURE_TOWER) &&
      s.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
  });
  if (target) {
    task(creep, "deliver");
    if (creep.transfer(target, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, target, { reusePath: 10 });
  } else if (!build(creep) && !fillControllerContainer(creep)) {
    upgrade(creep);
  }
};

const upgrader: Role = (creep) => (updateWorking(creep) ? upgrade(creep) : collectEnergy(creep));

const builder: Role = (creep) => {
  if (!updateWorking(creep)) return collectEnergy(creep);
  if (!build(creep)) upgrade(creep);
};

export const roles: Record<string, Role> = { harvester, upgrader, builder };

/** Runs every creep, isolating failures per creep. */
export function runCreeps(): void {
  for (const creep of Object.values(Game.creeps)) {
    if (creep.spawning) continue;
    const role = roles[creep.memory.role];
    if (!role) continue;
    try {
      role(creep);
    } catch (err) {
      log.error(`creep ${creep.name}`, describeError(err));
    }
  }
}
