import { byId, roomLandmarks } from "./core/cache";
import { isEnabled } from "./core/features";

/** Source links send to the controller link, or to the hub link when the controller link is full. */
export function runLinks(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!isEnabled(room, "links")) continue;
    const lm = roomLandmarks(room);
    const controllerLink = byId(lm.controllerLink);
    const hub = byId(lm.hubLink);
    for (const id of Object.values(lm.sourceLinks)) {
      const link = byId(id);
      if (!link || link.cooldown > 0 || link.store[RESOURCE_ENERGY] < 400) continue;
      const dest = [controllerLink, hub].find((d) => d && d.store.getFreeCapacity(RESOURCE_ENERGY) >= 200);
      if (dest) link.transferEnergy(dest);
    }
    if (hub && controllerLink && hub.cooldown === 0 && hub.store[RESOURCE_ENERGY] >= 400) {
      if (controllerLink.store.getFreeCapacity(RESOURCE_ENERGY) >= 400) hub.transferEnergy(controllerLink);
    }
  }
}
