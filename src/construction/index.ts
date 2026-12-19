import { PLAN_SEGMENT, requestSegments } from "../core/segments";
import { isEnabled, rclChanged } from "../core/features";
import { log } from "../core/log";
import { planned, sitePlaced } from "../history";
import { type BarrierLayer, barrierLines, type DefensePlan, planDefense } from "./defense";
import { checkVersion, CURRENT_VERSION, FIRST_VERSION, takeReplan } from "./version";
import { clearFor, isForeign, type TileStructure } from "./clear";
import { around, floodFill, keepsAccess, key, pickNear, type Point, stampSlots } from "./layout";

/** Ticks between planning runs; also runs on RCL change and after a global reset. */
const INTERVAL = 100;
/** Unbuilt sites a room may have at once, so builders focus and the 100-site cap is never hit. */
const MAX_ROOM_SITES = 10;
const MAX_ACCOUNT_SITES = 90;
/** Slots reserved for RCL 8 extensions (60) and towers (6); roads never go through them. */
const RESERVED_SLOTS = 66;

interface RoomPlan {
  /** Planner version this room was planned with, `vMAJOR.MINOR` (./version.ts). */
  ver?: string;
  anchor: Point;
  slots: Point[];
  sourceContainers: Point[];
  controllerContainer: Point | null;
  roads?: Point[];
  /** "x,y" of the hubs `roads` were planned from (spawn, then storage); roads are replanned when a hub is added. */
  roadHubs?: string[];
  /** Side of storage kept free of roads for the hub link (planned with the storage roads). */
  hubLink?: Point;
  links?: Point[];
  /** Barrier walls and ramparts, exit roads and tower spots; null when no barrier line exists. */
  defense?: DefensePlan | null;
}

/** Plans live in the global heap and persist in a raw segment, so a global reset costs no replanning. */
export { PLAN_SEGMENT };
const PLAN_VERSION = 3;
/** upgradeController works from this range. */
const UPGRADE_RANGE = 3;
let plans: Record<string, RoomPlan> = {};
let loaded = false;
let dirty = false;

/** Loads plans from the segment once per global reset. False while the segment is not readable yet. */
function loadPlans(): boolean {
  if (loaded) return true;
  requestSegments();
  const raw = RawMemory.segments[PLAN_SEGMENT];
  if (raw === undefined) return false;
  try {
    const data = raw ? (JSON.parse(raw) as { v: number; plans: Record<string, RoomPlan> }) : null;
    if (data?.v === PLAN_VERSION) plans = data.plans;
    for (const plan of Object.values(plans)) {
      if (plan.ver) continue;
      // Plans from before per-room versions: the v1.0 layout; a defense plan from before the controller ring is redone.
      plan.ver = FIRST_VERSION;
      if (plan.defense && (plan.defense as { v?: number }).v !== 4) plan.defense = undefined;
      dirty = true;
    }
  } catch {
    plans = {};
  }
  loaded = true;
  return true;
}

function savePlans(): void {
  if (!dirty) return;
  RawMemory.segments[PLAN_SEGMENT] = JSON.stringify({ v: PLAN_VERSION, plans });
  dirty = false;
}

const toPoint = (p: RoomPosition): Point => ({ x: p.x, y: p.y });

/** Cost matrix with every non-walkable structure (constructed walls included) blocked. */
function structureMatrix(room: Room): CostMatrix {
  const m = new PathFinder.CostMatrix();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (isForeign(s)) continue; // removed when its tile is needed
    if (s.structureType === STRUCTURE_ROAD) m.set(s.pos.x, s.pos.y, 1);
    else if (s.structureType !== STRUCTURE_CONTAINER && s.structureType !== STRUCTURE_RAMPART) m.set(s.pos.x, s.pos.y, 255);
  }
  return m;
}

/** End of the shortest walkable path from `from` to within `dist` of `to` (walls and structures respected). */
function pathEnd(room: Room, from: RoomPosition, to: RoomPosition, dist: number): Point | null {
  const matrix = structureMatrix(room);
  const res = PathFinder.search(
    from,
    { pos: to, range: dist },
    { maxRooms: 1, plainCost: 2, swampCost: 10, roomCallback: () => matrix },
  );
  const last = res.path[res.path.length - 1];
  if (!res.incomplete && last && last.getRangeTo(to) === dist) return toPoint(last);
  const terrain = room.getTerrain();
  return pickNear(to, from, dist, (x, y) => terrain.get(x, y) === TERRAIN_MASK_WALL);
}

/**
 * Controller container: in the upgrade area (range 3 of the controller, which may be behind a wall),
 * at the end of the shortest walkable path from the spawn, or a tile next to it with more free standing
 * tiles around it that are also in upgrade range. Upgraders stand next to it.
 */
function upgradeSpot(room: Room, from: RoomPosition, ctrl: RoomPosition, isWall: (x: number, y: number) => boolean): Point | null {
  const end = pathEnd(room, from, ctrl, UPGRADE_RANGE);
  if (!end) return null;
  const inRange = (x: number, y: number) => Math.max(Math.abs(x - ctrl.x), Math.abs(y - ctrl.y)) <= UPGRADE_RANGE;
  // Range 1 is the controller ring (walls): the container stands at range 2-3.
  const ok = (x: number, y: number) =>
    x > 0 && y > 0 && x < 49 && y < 49 && !isWall(x, y) && inRange(x, y) && Math.max(Math.abs(x - ctrl.x), Math.abs(y - ctrl.y)) > 1;
  const standing = (p: Point) => {
    let n = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && ok(p.x + dx, p.y + dy)) n++;
    return n;
  };
  let best = end;
  let bestN = standing(end);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const p = { x: end.x + dx, y: end.y + dy };
      if ((!dx && !dy) || !ok(p.x, p.y)) continue;
      const n = standing(p);
      if (n > bestN) {
        best = p;
        bestN = n;
      }
    }
  }
  return best;
}

function makePlan(room: Room, spawn: StructureSpawn): RoomPlan {
  const terrain = room.getTerrain();
  const blocked = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (s.structureType === STRUCTURE_WALL || s.structureType === STRUCTURE_SPAWN) blocked.add(key(s.pos.x, s.pos.y));
  }
  const isWall = (x: number, y: number) => terrain.get(x, y) === TERRAIN_MASK_WALL || blocked.has(key(x, y));

  const sourceContainers: Point[] = [];
  const avoid = new Set<string>();
  for (const src of room.find(FIND_SOURCES)) {
    around(src.pos, 2).forEach((k) => avoid.add(k));
    const spot = pathEnd(room, spawn.pos, src.pos, 1);
    if (spot) sourceContainers.push(spot);
  }
  for (const m of room.find(FIND_MINERALS)) around(m.pos, 1).forEach((k) => avoid.add(k));
  const ctrl = room.controller;
  const controllerContainer = ctrl ? upgradeSpot(room, spawn.pos, ctrl.pos, isWall) : null;
  if (ctrl) around(ctrl.pos, 3).forEach((k) => avoid.add(k));
  for (const c of [...sourceContainers, ...(controllerContainer ? [controllerContainer] : [])]) {
    around(c, 1).forEach((k) => avoid.add(k));
  }

  const slots = stampSlots(toPoint(spawn.pos), isWall, avoid, 10);
  return { anchor: toPoint(spawn.pos), slots, sourceContainers, controllerContainer };
}

const ORTHOGONAL = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const DIAGONAL = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];
const offsets = (room: Room, anchor: Point, d: number[][]): Point[] => {
  const terrain = room.getTerrain();
  return d.map(([dx, dy]) => ({ x: anchor.x + dx, y: anchor.y + dy })).filter((t) => terrain.get(t.x, t.y) !== TERRAIN_MASK_WALL);
};

/** The road diamond: the 4 orthogonal tiles next to the spawn. The diagonal corners are slots. */
function spawnRing(room: Room, anchor: Point): Point[] {
  return offsets(room, anchor, ORTHOGONAL);
}

/** Plans made before corner slots existed: put the spawn's diagonal corners first and keep roads off them. */
function addCornerSlots(room: Room, plan: RoomPlan): void {
  const have = new Set(plan.slots.map((s) => key(s.x, s.y)));
  const corners = offsets(room, plan.anchor, DIAGONAL).filter((c) => !have.has(key(c.x, c.y)));
  if (corners.length === 0) return;
  const ck = new Set(corners.map((c) => key(c.x, c.y)));
  plan.slots = [...corners, ...plan.slots];
  if (plan.roads) plan.roads = plan.roads.filter((r) => !ck.has(key(r.x, r.y)));
  dirty = true;
}

const dist2 = (a: Point, b: Point): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/**
 * Hubs roads start from: the spawn, and storage once built (most hauling starts or ends there). Each hub gets a
 * path to every container spot and to the hubs before it.
 */
function roadHubs(room: Room, plan: RoomPlan): Point[] {
  const hubs = [plan.anchor];
  if (room.storage?.my) hubs.push(toPoint(room.storage.pos));
  return hubs;
}

/** True when a hub was added since the roads were planned (plans from before hubs count the spawn only). */
function roadsStale(room: Room, plan: RoomPlan): boolean {
  if (!plan.roads) return true;
  const have = new Set(plan.roadHubs ?? [key(plan.anchor.x, plan.anchor.y)]);
  return roadHubs(room, plan).some((h) => !have.has(key(h.x, h.y)));
}

function planRoads(room: Room, plan: RoomPlan): Point[] {
  const reserved = new Set(plan.slots.slice(0, RESERVED_SLOTS).map((p) => key(p.x, p.y)));
  const matrix = new PathFinder.CostMatrix();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (isForeign(s)) continue;
    if (s.structureType === STRUCTURE_ROAD) matrix.set(s.pos.x, s.pos.y, 1);
    else if (s.structureType !== STRUCTURE_CONTAINER && s.structureType !== STRUCTURE_RAMPART) {
      matrix.set(s.pos.x, s.pos.y, 255);
    }
  }
  reserved.forEach((k) => {
    const [x, y] = k.split(",").map(Number);
    matrix.set(x, y, 255);
  });
  const goals = [...plan.sourceContainers, ...(plan.controllerContainer ? [plan.controllerContainer] : [])];
  for (const r of spawnRing(room, plan.anchor)) matrix.set(r.x, r.y, 1);

  const hubs = roadHubs(room, plan);
  const roads = new Map<string, Point>();
  hubs.forEach((hub, i) => {
    const origin = new RoomPosition(hub.x, hub.y, room.name);
    for (const g of [...hubs.slice(0, i), ...goals]) {
      const res = PathFinder.search(
        origin,
        { pos: new RoomPosition(g.x, g.y, room.name), range: 1 },
        { maxRooms: 1, plainCost: 2, swampCost: 10, roomCallback: () => matrix },
      );
      if (res.incomplete) continue;
      for (const p of res.path) {
        roads.set(key(p.x, p.y), toPoint(p));
        matrix.set(p.x, p.y, 1); // later paths reuse roads already planned
      }
    }
  });
  // Storage gets a road ring like the spawn's diamond: every free orthogonal side, except the side farthest from the
  // spawn that no path uses, which is kept for the hub link.
  plan.hubLink = undefined;
  if (hubs.length > 1) {
    const sides = offsets(room, hubs[1], ORTHOGONAL)
      .filter((t) => matrix.get(t.x, t.y) < 255)
      .sort((a, b) => dist2(b, plan.anchor) - dist2(a, plan.anchor));
    plan.hubLink = sides.find((t) => !roads.has(key(t.x, t.y)));
    for (const t of sides) if (t !== plan.hubLink) roads.set(key(t.x, t.y), t);
  }
  plan.roadHubs = hubs.map((h) => key(h.x, h.y));
  return [...roads.values()];
}

/** Free tile next to `at` (not wall, structure, road plan or kept-clear tile), closest to `toward`. */
function besideFree(room: Room, at: Point, toward: Point, skip: Set<string>): Point | null {
  const terrain = room.getTerrain();
  return pickNear(at, toward, 1, (x, y) => terrain.get(x, y) === TERRAIN_MASK_WALL || skip.has(key(x, y)));
}

/** Link spots: controller first, then sources farthest from the spawn, then next to storage. */
function planLinks(room: Room, plan: RoomPlan): Point[] {
  const skip = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) if (s.structureType !== STRUCTURE_RAMPART && !isForeign(s)) skip.add(key(s.pos.x, s.pos.y));
  for (const r of plan.roads ?? []) skip.add(key(r.x, r.y));
  for (const c of plan.sourceContainers) skip.add(key(c.x, c.y));
  if (plan.controllerContainer) skip.add(key(plan.controllerContainer.x, plan.controllerContainer.y));
  const links: Point[] = [];
  const add = (p: Point | null) => {
    if (!p) return;
    links.push(p);
    skip.add(key(p.x, p.y));
  };
  const ctrl = room.controller;
  // The controller link stays off the controller ring.
  if (ctrl) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) skip.add(key(ctrl.pos.x + dx, ctrl.pos.y + dy));
  if (plan.controllerContainer && ctrl) add(besideFree(room, plan.controllerContainer, toPoint(ctrl.pos), skip));
  const sources = room.find(FIND_SOURCES);
  const far = [...plan.sourceContainers].sort(
    (a, b) => Math.max(Math.abs(b.x - plan.anchor.x), Math.abs(b.y - plan.anchor.y)) -
      Math.max(Math.abs(a.x - plan.anchor.x), Math.abs(a.y - plan.anchor.y)),
  );
  for (const c of far) {
    const src = sources.find((s) => s.pos.getRangeTo(c.x, c.y) <= 1);
    add(besideFree(room, c, src ? toPoint(src.pos) : c, skip));
  }
  // The storage roads keep a side free for the hub link; plans from before that pick a free tile next to storage.
  const hub = plan.hubLink && !skip.has(key(plan.hubLink.x, plan.hubLink.y)) ? plan.hubLink : null;
  if (room.storage) add(hub ?? besideFree(room, toPoint(room.storage.pos), plan.anchor, skip));
  return links;
}

interface Placer {
  room: Room;
  /** Tiles that must stay reachable: free tiles around sources, minerals and the controller. */
  access: Point[];
  /** Tiles creeps cannot walk on (terrain walls and non-walkable structures/sites). */
  solid: Set<string>;
  /** Cached flood fill from the spawn over `solid`. */
  reach?: Set<string>;
  anchor: Point;
  occupied: Set<string>;
  budget: number;
  counts: Partial<Record<BuildableStructureConstant, number>>;
  /** Why sites are placed now (the feature step), for the build history. */
  why: string;
  /** "x,y" of planned road tiles (diamond, paths, exit roads): a leftover road there stays. */
  roadPlan: Set<string>;
}

const WALKABLE: string[] = [STRUCTURE_ROAD, STRUCTURE_CONTAINER, STRUCTURE_RAMPART];

/** Rejects a non-walkable structure that would cut off any tile next to a source, mineral or controller. */
function blocksAccess(p: Placer, type: BuildableStructureConstant, at: Point): boolean {
  if (WALKABLE.includes(type)) return false;
  const terrain = p.room.getTerrain();
  const blocked = (x: number, y: number) => terrain.get(x, y) === TERRAIN_MASK_WALL || p.solid.has(key(x, y));
  p.reach ??= floodFill(p.anchor, blocked);
  // A tile nobody can reach now cannot cut anything off.
  if (!p.reach.has(key(at.x, at.y))) return false;
  const targets = p.access.filter((t) => p.reach!.has(key(t.x, t.y)));
  return !keepsAccess(p.anchor, targets, blocked, at);
}

function place(p: Placer, type: BuildableStructureConstant, at: Point): boolean {
  if (p.budget <= 0 || p.occupied.has(key(at.x, at.y))) return false;
  if (blocksAccess(p, type, at)) {
    log.debug("construction", `${p.room.name}: skip ${type} at ${at.x},${at.y}, it would block access`);
    return false;
  }
  if (!clearTile(p, type, at)) return false;
  const res = p.room.createConstructionSite(at.x, at.y, type);
  if (res === OK) {
    p.budget--;
    p.occupied.add(key(at.x, at.y));
    if (!WALKABLE.includes(type)) {
      p.solid.add(key(at.x, at.y));
      p.reach = undefined;
    }
    p.counts[type] = (p.counts[type] ?? 0) + 1;
    sitePlaced(p.room.name, type, at.x, at.y, p.why);
    log.info("construction", `${p.room.name}: ${type} site at ${at.x},${at.y}`);
    return true;
  }
  if (res !== ERR_RCL_NOT_ENOUGH) log.warn("construction", `${p.room.name}: ${type} at ${at.x},${at.y} -> ${res}`);
  return false;
}

/**
 * Clears a planned tile for a `type` site: other players' structures and ownerless leftovers in the way are
 * destroyed (after their energy was taken; the ruin keeps the rest), and so is a road where a building is due.
 * True when the site can go there now; after a removal the site follows on a later run.
 */
function clearTile(p: Placer, type: BuildableStructureConstant, at: Point): boolean {
  const here = p.room.lookForAt(LOOK_STRUCTURES, at.x, at.y);
  const k = key(at.x, at.y);
  const verdicts = here.map((s) => {
    const t: TileStructure = {
      type: s.structureType,
      my: "my" in s ? (s as OwnedStructure).my : undefined,
      energy: "store" in s ? ((s as AnyStoreStructure).store.getUsedCapacity(RESOURCE_ENERGY) ?? 0) : 0,
    };
    return clearFor(type, t, p.roadPlan.has(k));
  });
  if (verdicts.includes("own")) return false;
  if (!verdicts.some((v) => v === "remove" || v === "wait")) return true;
  if (p.room.find(FIND_HOSTILE_CREEPS).length > 0) return false; // destroy() is refused then
  here.forEach((s, i) => {
    if (verdicts[i] === "wait") {
      log.debug("construction", `${p.room.name}: ${s.structureType} at ${at.x},${at.y} holds energy, removed once emptied`);
    } else if (verdicts[i] === "remove") {
      const res = s.destroy();
      log.info("construction", `${p.room.name}: removing ${s.structureType} at ${at.x},${at.y} for a ${type} -> ${res}`);
    }
  });
  return false;
}

/** Places sites in `slots` until the RCL allows no more of `type`. */
function fillSlots(p: Placer, type: BuildableStructureConstant, slots: Point[], rcl: number): void {
  const allowed = CONTROLLER_STRUCTURES[type][rcl] ?? 0;
  for (const slot of slots) {
    if ((p.counts[type] ?? 0) >= allowed || p.budget <= 0) return;
    place(p, type, slot);
  }
}

/** Free tiles next to sources, minerals and the controller (cached per room: terrain never changes). */
const accessCache: Record<string, Point[]> = {};
function accessTiles(room: Room): Point[] {
  if (accessCache[room.name]) return accessCache[room.name];
  const terrain = room.getTerrain();
  const objects: RoomPosition[] = [
    ...room.find(FIND_SOURCES).map((s) => s.pos),
    ...room.find(FIND_MINERALS).map((m) => m.pos),
    ...(room.controller ? [room.controller.pos] : []),
  ];
  const out: Point[] = [];
  for (const o of objects) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const x = o.x + dx;
        const y = o.y + dy;
        if ((dx || dy) && x > 0 && x < 49 && y > 0 && y < 49 && terrain.get(x, y) !== TERRAIN_MASK_WALL) out.push({ x, y });
      }
    }
  }
  return (accessCache[room.name] = out);
}

function planRoom(room: Room): void {
  const ctrl = room.controller;
  const spawn = room.find(FIND_MY_SPAWNS)[0];
  if (!ctrl?.my || !spawn) return;
  if (takeReplan(room.name) && plans[room.name]) {
    log.info("construction", `${room.name}: replanning by hand (was ${plans[room.name].ver})`);
    delete plans[room.name];
  }
  if (plans[room.name] && !checkPlanVersion(room.name, plans[room.name])) return;
  if (!plans[room.name] || plans[room.name].anchor.x !== spawn.pos.x || plans[room.name].anchor.y !== spawn.pos.y) {
    const why = plans[room.name] ? "spawn moved" : "no plan";
    const cpu = Game.cpu.getUsed();
    plans[room.name] = { ver: CURRENT_VERSION, ...makePlan(room, spawn) };
    planned(room.name, "layout", why, Game.cpu.getUsed() - cpu);
    dirty = true;
  }
  const plan = plans[room.name];
  addCornerSlots(room, plan);

  const occupied = new Set<string>();
  const counts: Placer["counts"] = {};
  const containerSpots = new Set(
    [...plan.sourceContainers, ...(plan.controllerContainer ? [plan.controllerContainer] : [])].map((c) => key(c.x, c.y)),
  );
  for (const s of room.find(FIND_STRUCTURES)) {
    // Other players' structures and leftover containers off the container spots are cleared when their tile is due.
    if (isForeign(s)) continue;
    const k = key(s.pos.x, s.pos.y);
    const leftover = s.structureType === STRUCTURE_CONTAINER && !containerSpots.has(k);
    if (s.structureType !== STRUCTURE_ROAD && s.structureType !== STRUCTURE_RAMPART && !leftover) occupied.add(k);
    const t = s.structureType as BuildableStructureConstant;
    counts[t] = (counts[t] ?? 0) + 1;
  }
  const sites = room.find(FIND_MY_CONSTRUCTION_SITES);
  for (const s of sites) {
    occupied.add(key(s.pos.x, s.pos.y));
    counts[s.structureType] = (counts[s.structureType] ?? 0) + 1;
  }
  const accountRoom = MAX_ACCOUNT_SITES - Object.keys(Game.constructionSites).length;
  const solid = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) {
    if (!WALKABLE.includes(s.structureType)) solid.add(key(s.pos.x, s.pos.y));
  }
  for (const s of sites) if (!WALKABLE.includes(s.structureType)) solid.add(key(s.pos.x, s.pos.y));
  const p: Placer = {
    room,
    access: accessTiles(room),
    solid,
    anchor: plan.anchor,
    occupied,
    counts,
    budget: Math.min(MAX_ROOM_SITES - sites.length, accountRoom),
    why: "",
    roadPlan: new Set([...spawnRing(room, plan.anchor), ...(plan.roads ?? [])].map((r) => key(r.x, r.y))),
  };
  const rcl = ctrl.level;

  // The defense plan picks the tower spots, so it is made before the first tower (bucket permitting).
  // Plans from an older planner, or for another number of lines, are redone once.
  const lines = barrierLines();
  if (plan.defense && plan.defense.lines !== lines) plan.defense = undefined;
  if (plan.defense === undefined && Game.cpu.bucket >= DEFENSE_PLAN_BUCKET) {
    const cpu = Game.cpu.getUsed();
    plan.defense = planDefense(room, plan.anchor, plan.slots.slice(0, RESERVED_SLOTS), keepTiles(plan), lines);
    planned(room.name, "defense", plan.defense ? "barrier line" : "no barrier line found", Game.cpu.getUsed() - cpu);
    dirty = true;
  }
  for (const r of plan.defense?.exitRoads ?? []) p.roadPlan.add(key(r.x, r.y));
  const towerSpots = plan.defense?.towers ?? [];
  const towerKeys = new Set(towerSpots.map((t) => key(t.x, t.y)));
  const freeSlots = plan.slots.filter((s) => !towerKeys.has(key(s.x, s.y)));

  p.why = `towers rcl${rcl}`;
  if (isEnabled(room, "towers")) fillSlots(p, STRUCTURE_TOWER, towerSpots.length ? towerSpots : plan.slots, rcl);
  p.why = `storage rcl${rcl}`;
  if (isEnabled(room, "storage")) fillSlots(p, STRUCTURE_STORAGE, freeSlots, rcl);
  p.why = `extensions rcl${rcl}`;
  if (isEnabled(room, "extensions")) fillSlots(p, STRUCTURE_EXTENSION, freeSlots, rcl);
  // Order: extensions, then containers, then roads.
  const extensionsBuilt = room.find(FIND_MY_STRUCTURES, {
    filter: (s) => s.structureType === STRUCTURE_EXTENSION,
  }).length;
  const extensionsDone =
    !isEnabled(room, "extensions") || extensionsBuilt >= (CONTROLLER_STRUCTURES[STRUCTURE_EXTENSION][rcl] ?? 0);
  // Containers are done when no container site is open and nothing more could be placed.
  const budgetBefore = p.budget;
  p.why = "containers";
  if (extensionsDone && isEnabled(room, "sourceContainers")) fillSlots(p, STRUCTURE_CONTAINER, plan.sourceContainers, rcl);
  if (extensionsDone && isEnabled(room, "controllerContainer") && plan.controllerContainer) {
    fillSlots(p, STRUCTURE_CONTAINER, [plan.controllerContainer], rcl);
  }
  const containerSites = sites.filter((s) => s.structureType === STRUCTURE_CONTAINER).length;
  const containersDone = extensionsDone && containerSites === 0 && p.budget === budgetBefore && p.budget > 0;
  if (containersDone && isEnabled(room, "roads")) {
    if (roadsStale(room, plan)) {
      const why = plan.roads ? "storage built" : "containers done";
      const cpu = Game.cpu.getUsed();
      plan.roads = planRoads(room, plan);
      planned(room.name, "roads", why, Game.cpu.getUsed() - cpu);
      dirty = true;
      for (const r of plan.roads) p.roadPlan.add(key(r.x, r.y));
    }
    p.why = "roads";
    const roadKeys = new Set(
      room
        .find(FIND_STRUCTURES, { filter: (s) => s.structureType === STRUCTURE_ROAD })
        .map((s) => key(s.pos.x, s.pos.y)),
    );
    // The ring around the spawn first (busiest tiles; range 1 is never a slot), then the planned paths.
    for (const r of [...spawnRing(room, plan.anchor), ...(plan.roads ?? [])]) {
      if (p.budget <= 0) break;
      if (roadKeys.has(key(r.x, r.y)) || p.occupied.has(key(r.x, r.y))) continue;
      if (r.x === plan.anchor.x && r.y === plan.anchor.y) continue;
      place(p, STRUCTURE_ROAD, r);
    }
  }
  // Exit roads before any wall or rampart, so the ramparts land on roads creeps already use.
  p.why = "exit roads";
  let exitRoadsDone = !isEnabled(room, "exitRoads");
  if (containersDone && plan.defense && isEnabled(room, "exitRoads")) {
    exitRoadsDone = true;
    for (const r of plan.defense.exitRoads) {
      if (roadAt(room, r)) continue;
      // A tile taken by another structure can never get its road: it does not hold the barriers back.
      const site = room.lookForAt(LOOK_CONSTRUCTION_SITES, r.x, r.y).length > 0;
      if (!site && p.occupied.has(key(r.x, r.y))) continue;
      exitRoadsDone = false;
      if (p.budget <= 0 || site) continue;
      place(p, STRUCTURE_ROAD, r);
    }
  }
  p.why = "defense";
  if (extensionsDone && exitRoadsDone && plan.defense) placeDefense(p, plan.defense, room);
  if (isEnabled(room, "links")) {
    if (!plan.roads) {
      const cpu = Game.cpu.getUsed();
      plan.roads = planRoads(room, plan);
      planned(room.name, "roads", "links", Game.cpu.getUsed() - cpu);
      dirty = true;
      for (const r of plan.roads) p.roadPlan.add(key(r.x, r.y));
    }
    // Recompute once storage exists, so the hub link gets a spot.
    if (!plan.links || (room.storage && plan.links.length <= plan.sourceContainers.length + 1)) {
      const cpu = Game.cpu.getUsed();
      const why = plan.links ? "storage built" : `links rcl${rcl}`;
      plan.links = planLinks(room, plan);
      planned(room.name, "links", why, Game.cpu.getUsed() - cpu);
      dirty = true;
    }
    p.why = `links rcl${rcl}`;
    fillSlots(p, STRUCTURE_LINK, plan.links, rcl);
  }
}

/** Rooms on an incompatible planner version already warned about since the last global reset. */
const versionWarned = new Set<string>();

/**
 * Brings a room's plan to the current minor (dropping the parts that minor redoes, planned again lazily) and
 * says whether the planner may work on it. A plan on another major is left alone: no new sites.
 */
function checkPlanVersion(roomName: string, plan: RoomPlan): boolean {
  const check = checkVersion(plan.ver);
  if (check.kind === "current") return true;
  if (check.kind === "incompatible") {
    if (!versionWarned.has(roomName)) {
      versionWarned.add(roomName);
      log.warn("construction", `${roomName}: planned with ${plan.ver}, planner is ${CURRENT_VERSION} (incompatible): no new sites; Memory.replanRooms = ["${roomName}"] to replan`);
    }
    return false;
  }
  if (check.redo.includes("layout")) {
    delete plans[roomName]; // replanned from scratch below
  } else {
    if (check.redo.includes("roads")) plan.roads = undefined;
    if (check.redo.includes("links")) plan.links = undefined;
    if (check.redo.includes("defense")) plan.defense = undefined;
    log.info("construction", `${roomName}: plan ${plan.ver} -> ${CURRENT_VERSION}${check.redo.length ? `, redo ${check.redo.join(", ")}` : ""}`);
    plan.ver = CURRENT_VERSION;
  }
  dirty = true;
  return true;
}

/** Planning the defense line runs a max-flow over the room (tens of CPU, once): only with a healthy bucket. */
const DEFENSE_PLAN_BUCKET = 3000;

/** Tiles the barrier must keep inside: containers and links. */
function keepTiles(plan: RoomPlan): Point[] {
  return [...plan.sourceContainers, ...(plan.controllerContainer ? [plan.controllerContainer] : []), ...(plan.links ?? [])];
}

function roadAt(room: Room, at: Point): boolean {
  return room.lookForAt(LOOK_STRUCTURES, at.x, at.y).some((s) => s.structureType === STRUCTURE_ROAD);
}

/** Structure types a rampart goes over (`coreRamparts`). */
const CORE: StructureConstant[] = ["spawn", "tower", "storage", "terminal"];

/** Rampart site on a tile unless one is there already (ramparts may share a tile with any structure). */
function placeRampart(p: Placer, at: Point): void {
  if (p.budget <= 0) return;
  const here = p.room.lookAt(at.x, at.y);
  if (here.some((l) => l.structure && isForeign(l.structure))) {
    clearTile(p, STRUCTURE_RAMPART, at);
    return;
  }
  if (here.some((l) => l.structure?.structureType === STRUCTURE_RAMPART || l.constructionSite)) return;
  const res = p.room.createConstructionSite(at.x, at.y, STRUCTURE_RAMPART);
  if (res === OK) {
    p.budget--;
    sitePlaced(p.room.name, STRUCTURE_RAMPART, at.x, at.y, p.why);
    log.info("construction", `${p.room.name}: rampart site at ${at.x},${at.y}`);
  } else if (res !== ERR_RCL_NOT_ENOUGH) {
    log.warn("construction", `${p.room.name}: rampart at ${at.x},${at.y} -> ${res}`);
  }
}

/**
 * A controller ring wall. It skips the access check on purpose (the ring closes the controller's free tiles),
 * and any tile with a structure (a road gets a rampart, which hostiles cannot pass either).
 */
function placeRingWall(p: Placer, at: Point): void {
  if (p.budget <= 0) return;
  const here = p.room.lookAt(at.x, at.y);
  if (here.some((l) => l.constructionSite || l.creep?.my === false)) return;
  if (here.some((l) => l.structure && isForeign(l.structure))) {
    clearTile(p, STRUCTURE_WALL, at);
    return;
  }
  const structs = here.filter((l) => l.structure).map((l) => l.structure!.structureType);
  if (structs.includes(STRUCTURE_WALL) || structs.includes(STRUCTURE_RAMPART)) return;
  if (structs.length > 0) {
    if (structs.every((t) => t === STRUCTURE_ROAD)) placeRampart(p, at);
    return;
  }
  const res = p.room.createConstructionSite(at.x, at.y, STRUCTURE_WALL);
  if (res === OK) {
    p.budget--;
    p.occupied.add(key(at.x, at.y));
    sitePlaced(p.room.name, STRUCTURE_WALL, at.x, at.y, p.why);
    log.info("construction", `${p.room.name}: controller ring wall site at ${at.x},${at.y}`);
  } else if (res !== ERR_RCL_NOT_ENOUGH) {
    log.warn("construction", `${p.room.name}: controller ring wall at ${at.x},${at.y} -> ${res}`);
  }
}

function placeLayer(p: Placer, layer: BarrierLayer, room: Room): void {
  for (const r of layer.ramparts) placeRampart(p, r);
  for (const w of layer.walls) {
    if (p.budget <= 0) break;
    if (p.occupied.has(key(w.x, w.y))) continue;
    // A road laid since planning keeps the tile passable: rampart it instead.
    if (roadAt(room, w)) placeRampart(p, w);
    else place(p, STRUCTURE_WALL, w);
  }
}

/** Every tile of the layer holds a finished wall or rampart. */
function layerBuilt(room: Room, layer: BarrierLayer): boolean {
  return [...layer.walls, ...layer.ramparts].every((t) =>
    room.lookForAt(LOOK_STRUCTURES, t.x, t.y).some((s) => s.structureType === STRUCTURE_WALL || s.structureType === STRUCTURE_RAMPART),
  );
}

/**
 * Outer barrier line (`barriers`) and ramparts over core structures (`coreRamparts`) first; each inner
 * line only once everything before it is built.
 */
function placeDefense(p: Placer, plan: DefensePlan, room: Room): void {
  const core = room.find(FIND_MY_STRUCTURES, { filter: (s) => CORE.includes(s.structureType) });
  p.why = "core ramparts";
  if (isEnabled(room, "coreRamparts")) for (const s of core) placeRampart(p, { x: s.pos.x, y: s.pos.y });
  p.why = "outer line";
  if (!isEnabled(room, "barriers")) return;
  placeLayer(p, plan, room);
  p.why = "controller ring";
  for (const w of plan.controllerRing ?? []) placeRingWall(p, w);
  const coreDone = !isEnabled(room, "coreRamparts") ||
    core.every((s) => s.pos.lookFor(LOOK_STRUCTURES).some((r) => r.structureType === STRUCTURE_RAMPART));
  if (!coreDone || !layerBuilt(room, plan)) return;
  for (const [i, layer] of (plan.inner ?? []).entries()) {
    p.why = `inner line ${i + 1}`;
    placeLayer(p, layer, room);
    if (!layerBuilt(room, layer)) return;
  }
}

/** Places construction sites for every owned room, gated by RCL features. */
export function runConstruction(): void {
  if (!loadPlans()) return;
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const due = Game.time % INTERVAL === 0 || rclChanged.has(room.name) || !plans[room.name];
    if (!due) continue;
    planRoom(room);
  }
  savePlans();
  if (Game.time % 100 === 50) clearStrayWalls();
}

/**
 * Removes leftover walls in no barrier line with `destroy()` (allowed for any structure in an owned room;
 * no creep time, no energy back; refused while hostiles are in the room). Every 100 ticks.
 */
function clearStrayWalls(): void {
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my || room.find(FIND_HOSTILE_CREEPS).length > 0) continue;
    for (const w of wallsToDismantle(room)) {
      const res = w.destroy();
      log.info("defense", `${room.name}: destroyed stray wall at ${w.pos.x},${w.pos.y} -> ${res}`);
    }
  }
}

/** "x,y" keys of the walls this bot planned or kept in a room (leftover walls facing the outside); only these are repaired. */
const wallKeys: Record<string, { plan: DefensePlan; keys: Set<string> }> = {};
export function plannedWalls(roomName: string): Set<string> {
  const d = plans[roomName]?.defense;
  if (!d) return new Set();
  const hit = wallKeys[roomName];
  if (hit && hit.plan === d) return hit.keys;
  const keys = new Set([d, ...(d.inner ?? [])].flatMap((l) => l.walls.map((w) => key(w.x, w.y))));
  for (const w of [...(d.kept ?? []), ...(d.innerKept ?? []), ...(d.controllerRing ?? [])]) keys.add(key(w.x, w.y));
  wallKeys[roomName] = { plan: d, keys };
  return keys;
}

/** Leftover walls still standing that the defense plan marked for removal (gated by `dismantleWalls`). */
function wallsToDismantle(room: Room): StructureWall[] {
  const d = plans[room.name]?.defense;
  if (!d?.dismantle?.length || !isEnabled(room, "dismantleWalls")) return [];
  const out: StructureWall[] = [];
  for (const p of d.dismantle) {
    const w = room.lookForAt(LOOK_STRUCTURES, p.x, p.y).find((s) => s.structureType === STRUCTURE_WALL);
    if (w) out.push(w as StructureWall);
  }
  return out;
}

/** Debug helper: the cached plan for a room. */
export function getPlan(roomName: string): RoomPlan | undefined {
  return plans[roomName];
}
