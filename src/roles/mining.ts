import { go, task } from "./common";
import { controllerContainer, linkNear, sourceContainer } from "./logistics";

/**
 * Static miner: parks on its source's container and harvests forever; energy drops into the container.
 * With a CARRY part and a link next to it, it pushes energy into the link instead.
 */
export function miner(creep: Creep): void {
  const source = creep.memory.sourceId ? Game.getObjectById(creep.memory.sourceId) : null;
  if (!source) return;
  const box = sourceContainer(source);
  const spot = box?.pos ?? source.pos;
  const range = box ? 0 : 1;
  if (creep.pos.getRangeTo(spot) > range) {
    task(creep, "mine");
    go(creep, spot, { range, reusePath: 50 });
    return;
  }
  task(creep, "mine");
  if (creep.store.getCapacity() > 0) {
    const link = linkNear(creep.pos, 1);
    if (link && creep.store.getFreeCapacity() === 0) creep.transfer(link, RESOURCE_ENERGY);
    else if (box && box.hits < box.hitsMax * 0.8 && creep.store[RESOURCE_ENERGY] > 0 && creep.getActiveBodyparts(WORK) > 0) {
      creep.repair(box);
      return;
    }
  }
  creep.harvest(source);
}

/**
 * Hauler: carries energy from its source container (and spills around it) to where it is needed:
 * spawn and extensions first, then towers, the controller container, and storage.
 */
export function hauler(creep: Creep, deliver: (c: Creep) => boolean): void {
  if (creep.memory.working && creep.store[RESOURCE_ENERGY] === 0) creep.memory.working = false;
  if (!creep.memory.working && creep.store.getFreeCapacity() === 0) creep.memory.working = true;

  if (!creep.memory.working) {
    const source = creep.memory.sourceId ? Game.getObjectById(creep.memory.sourceId) : null;
    if (!source) return;
    const box = sourceContainer(source);
    const spill = source.pos.findInRange(FIND_DROPPED_RESOURCES, 2, {
      filter: (r) => r.resourceType === RESOURCE_ENERGY && r.amount >= 50,
    })[0];
    if (spill) {
      task(creep, "pickup");
      if (creep.pickup(spill) === ERR_NOT_IN_RANGE) go(creep, spill, { reusePath: 50 });
      return;
    }
    if (box && box.store[RESOURCE_ENERGY] >= Math.min(creep.store.getFreeCapacity(), 200)) {
      task(creep, "haul");
      if (creep.withdraw(box, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, box, { reusePath: 50 });
      return;
    }
    // Go home half full rather than idle when the container is slow.
    if (creep.store[RESOURCE_ENERGY] >= creep.store.getCapacity() / 2) {
      creep.memory.working = true;
    } else {
      task(creep, "haul");
      if (creep.pos.getRangeTo(source) > 2) go(creep, source, { range: 2, reusePath: 50 });
      return;
    }
  }

  if (deliver(creep)) return;
  const ctrlBox = controllerContainer(creep.room);
  const room = creep.room;
  const dest =
    ctrlBox && ctrlBox.store.getFreeCapacity(RESOURCE_ENERGY) > 0
      ? ctrlBox
      : room.storage && room.storage.store.getFreeCapacity(RESOURCE_ENERGY) > 0
        ? room.storage
        : null;
  if (!dest) {
    task(creep, "idle");
    return;
  }
  task(creep, "stock");
  if (creep.transfer(dest, RESOURCE_ENERGY) === ERR_NOT_IN_RANGE) go(creep, dest, { reusePath: 50 });
}
