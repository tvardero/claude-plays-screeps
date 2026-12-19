import { log } from "./log";

/**
 * RCL gates. Each behavior declares the roadmap stage it belongs to and the minimum
 * controller level it needs; it switches on per room as soon as the room qualifies.
 * `Memory.disabledFeatures` turns any feature off by name from the console.
 */
export interface Feature {
  stage: number;
  minRcl: number;
  description: string;
}

export const FEATURES = {
  extensions: { stage: 1, minRcl: 2, description: "extension sites around the spawn" },
  sourceContainers: { stage: 1, minRcl: 2, description: "container next to each source" },
  controllerContainer: { stage: 1, minRcl: 2, description: "container near the controller, filled by idle harvesters" },
  towers: { stage: 1, minRcl: 3, description: "tower sites next to the spawn" },
  roads: { stage: 1, minRcl: 2, description: "roads from the spawn to sources and controller, after extensions and containers" },
  staticMining: { stage: 2, minRcl: 2, description: "5-WORK miners on source containers, haulers sized by distance" },
  storage: { stage: 2, minRcl: 4, description: "storage site next to the spawn; haulers stock it" },
  links: { stage: 2, minRcl: 5, description: "controller and source links; source links send to the controller" },
  barriers: { stage: 3, minRcl: 2, description: "walls on the min-cut line between exits and the core, ramparts where exit roads cross it" },
  exitRoads: { stage: 3, minRcl: 2, description: "roads from the spawn to each exit side" },
  dismantleWalls: { stage: 3, minRcl: 2, description: "destroy() cheap leftover walls that are in no barrier line (no creep time, no energy back)" },
  coreRamparts: { stage: 3, minRcl: 2, description: "ramparts over spawn, towers, storage and terminal" },
  remoteMining: { stage: 5, minRcl: 4, description: "miners, haulers (also looting abandoned structures) and a reserver in the rooms of Memory.remoteRooms" },
  remoteRoads: { stage: 5, minRcl: 4, description: "road sites from home storage or spawn to each remote container; remote haulers build and repair them" },
  towerTargeting: { stage: 3, minRcl: 3, description: "towers focus the top threat they can out-damage, repair barriers to the RCL target" },
} satisfies Record<string, Feature>;

export type FeatureName = keyof typeof FEATURES;

/** Features a room at `rcl` qualifies for, ignoring manual overrides. Pure. */
export function featuresForRcl(rcl: number, disabled: readonly string[] = []): FeatureName[] {
  return (Object.keys(FEATURES) as FeatureName[]).filter(
    (name) => FEATURES[name].minRcl <= rcl && !disabled.includes(name),
  );
}

export function isEnabled(room: Room, name: FeatureName): boolean {
  const ctrl = room.controller;
  if (!ctrl?.my) return false;
  return FEATURES[name].minRcl <= ctrl.level && !(Memory.disabledFeatures ?? []).includes(name);
}

/** Set when a room's RCL changed this tick, so planners can react at once instead of on their timer. */
export const rclChanged = new Set<string>();

/** Tracks RCL per room and logs which features each level-up enables. */
export function trackRcl(): void {
  rclChanged.clear();
  const rooms = (Memory.rooms ??= {});
  for (const room of Object.values(Game.rooms)) {
    const ctrl = room.controller;
    if (!ctrl?.my) continue;
    const mem = (rooms[room.name] ??= {});
    if (mem.rcl === ctrl.level) continue;
    const before = featuresForRcl(mem.rcl ?? 0);
    const added = featuresForRcl(ctrl.level).filter((f) => !before.includes(f));
    log.info("features", `${room.name}: RCL ${mem.rcl ?? "?"} -> ${ctrl.level}, enabled: ${added.join(", ") || "none"}`);
    mem.rcl = ctrl.level;
    rclChanged.add(room.name);
  }
  for (const name in rooms) {
    if (!Game.rooms[name]?.controller?.my) delete rooms[name];
  }
}
