import { isEnabled } from "./core/features";

/** Source links send to the controller link, or to the hub link when the controller link is full. */
export function runLinks(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!isEnabled(room, "links")) continue;
    const links = room.find(FIND_MY_STRUCTURES, {
      filter: (s): s is StructureLink => s.structureType === STRUCTURE_LINK,
    });
    if (links.length < 2) continue;
    const ctrl = room.controller!;
    const controllerLink = links.find((l) => l.pos.inRangeTo(ctrl, 4));
    const sources = room.find(FIND_SOURCES);
    const sourceLinks = links.filter((l) => l !== controllerLink && sources.some((s) => l.pos.inRangeTo(s, 2)));
    const hub = links.find((l) => l !== controllerLink && !sourceLinks.includes(l));
    for (const link of sourceLinks) {
      if (link.cooldown > 0 || link.store[RESOURCE_ENERGY] < 400) continue;
      const dest = [controllerLink, hub].find((d) => d && d.store.getFreeCapacity(RESOURCE_ENERGY) >= 200);
      if (dest) link.transferEnergy(dest);
    }
    if (hub && controllerLink && hub.cooldown === 0 && hub.store[RESOURCE_ENERGY] >= 400) {
      if (controllerLink.store.getFreeCapacity(RESOURCE_ENERGY) >= 400) hub.transferEnergy(controllerLink);
    }
  }
}
