import { describeError, log } from "../core/log";
import {
  build,
  cleanTraffic,
  collectEnergy,
  fillControllerContainer,
  go,
  harvest,
  repair,
  task,
  updateWorking,
  upgrade,
} from "./common";
import { claimFillTarget } from "./logistics";
import { hauler, miner } from "./mining";

type Role = (creep: Creep) => void;

/** Fills spawn, extensions and towers. Returns false when nothing needs energy. */
export function deliver(creep: Creep): boolean {
  const target = claimFillTarget(creep);
  if (!target) return false;
  task(creep, "deliver");
  if (creep.transfer(target, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, target);
  return true;
}

const harvester: Role = (creep) => {
  if (!updateWorking(creep)) return harvest(creep);
  if (!deliver(creep) && !build(creep) && !fillControllerContainer(creep)) upgrade(creep);
};

const upgrader: Role = (creep) => (updateWorking(creep) ? upgrade(creep) : collectEnergy(creep, true));

const builder: Role = (creep) => {
  if (!updateWorking(creep)) return collectEnergy(creep);
  if (!build(creep) && !repair(creep)) upgrade(creep);
};

export const roles: Record<string, Role> = {
  harvester,
  upgrader,
  builder,
  miner,
  hauler: (creep) => hauler(creep, deliver),
};

/** Runs every creep, isolating failures per creep. */
export function runCreeps(): void {
  cleanTraffic();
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
