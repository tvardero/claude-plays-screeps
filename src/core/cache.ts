/**
 * CPU caches. Policy: trade memory for CPU.
 * - Per-tick room index in the heap: structures grouped by type, built once per room per tick
 *   instead of a filtered find() per creep.
 * - Cross-tick structure ids in the heap (`landmarks`), refreshed every LANDMARK_TTL ticks or when
 *   the structure count changes; rebuilt lazily after a global reset.
 */

export interface RoomIndex {
  byType: Partial<Record<StructureConstant, Structure[]>>;
  sites: ConstructionSite[];
}

const index: Record<string, { time: number; data: RoomIndex }> = {};

export function roomIndex(room: Room): RoomIndex {
  const hit = index[room.name];
  if (hit && hit.time === Game.time) return hit.data;
  const byType: RoomIndex["byType"] = {};
  for (const s of room.find(FIND_STRUCTURES)) (byType[s.structureType] ??= []).push(s);
  const data = { byType, sites: room.find(FIND_MY_CONSTRUCTION_SITES) };
  index[room.name] = { time: Game.time, data };
  return data;
}

export function structures<T extends Structure>(room: Room, type: StructureConstant): T[] {
  return (roomIndex(room).byType[type] ?? []) as T[];
}

/** Ids of structures tied to fixed places (source containers, controller container, links). */
export interface Landmarks {
  time: number;
  structureCount: number;
  sourceContainers: Record<string, Id<StructureContainer>>;
  controllerContainer?: Id<StructureContainer>;
  controllerLink?: Id<StructureLink>;
  sourceLinks: Record<string, Id<StructureLink>>;
  hubLink?: Id<StructureLink>;
}

const LANDMARK_TTL = 500;
const landmarks: Record<string, Landmarks> = {};

function scanLandmarks(room: Room, count: number): Landmarks {
  const lm: Landmarks = { time: Game.time, structureCount: count, sourceContainers: {}, sourceLinks: {} };
  const sources = room.find(FIND_SOURCES);
  const ctrl = room.controller;
  for (const c of structures<StructureContainer>(room, STRUCTURE_CONTAINER)) {
    const src = sources.find((s) => s.pos.isNearTo(c));
    if (src) lm.sourceContainers[src.id] = c.id;
    else if (ctrl && c.pos.inRangeTo(ctrl, 3)) lm.controllerContainer = c.id;
  }
  for (const l of structures<StructureLink>(room, STRUCTURE_LINK)) {
    if (!l.my) continue;
    const src = sources.find((s) => s.pos.inRangeTo(l, 2));
    if (ctrl && l.pos.inRangeTo(ctrl, 4)) lm.controllerLink = l.id;
    else if (src) lm.sourceLinks[src.id] = l.id;
    else lm.hubLink = l.id;
  }
  return lm;
}

export function roomLandmarks(room: Room): Landmarks {
  const count = room.find(FIND_STRUCTURES).length;
  const lm = landmarks[room.name];
  if (lm && lm.structureCount === count && Game.time - lm.time < LANDMARK_TTL) return lm;
  return (landmarks[room.name] = scanLandmarks(room, count));
}

/** getObjectById that tolerates a missing id. */
export function byId<T extends _HasId>(id: Id<T> | undefined): T | null {
  return id ? Game.getObjectById(id) : null;
}
