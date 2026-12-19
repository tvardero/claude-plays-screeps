import { log } from "../core/log";
import { standNear } from "../parking";

/** Hits seen last tick, per scout name (heap; a reset only skips one damage report). */
const lastHits: Record<string, number> = {};
/** Scouts whose arrival was reported (heap; a reset may report it again). */
const arrived = new Set<string>();

/**
 * Scout: walks to `Memory.scoutRoom` and stands near its center for vision. Spawned by hand (see the
 * Memory-toggles wiki). Reports arrival and every hit it takes as WARN, so the reaction shows in the log ring.
 * No scout room set: parks where it is.
 */
export function scout(creep: Creep): void {
  const room = Memory.scoutRoom;
  const prev = lastHits[creep.name];
  if (prev !== undefined && creep.hits < prev) {
    log.warn("scout", `${creep.name} hit in ${creep.room.name} at ${creep.pos.x},${creep.pos.y}: ${creep.hits}/${creep.hitsMax}`);
  }
  lastHits[creep.name] = creep.hits;
  if (!room) return;
  if (creep.room.name === room && creep.pos.x > 0 && creep.pos.x < 49 && creep.pos.y > 0 && creep.pos.y < 49) {
    const owner = creep.room.controller?.owner?.username ?? "nobody";
    if (!arrived.has(creep.name)) {
      arrived.add(creep.name);
      log.warn("scout", `${creep.name} entered ${room} (owner ${owner})`);
    }
  }
  standNear(creep, new RoomPosition(25, 25, room), 5);
}
