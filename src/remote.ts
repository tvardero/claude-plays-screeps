/**
 * Remote mining: neighbor rooms listed in `Memory.remoteRooms[home]` are mined by remote miners (build and sit on a
 * container per source), emptied by remote haulers (which also loot energy from abandoned hostile structures there)
 * and reserved by a 2-CLAIM reserver (doubles the sources to 10 energy/tick). State per remote room lives in
 * `Memory.remotes` (sources, controller, reservation, loot, danger). The room is unsafe while the enemy force seen
 * there (danger) beats the remote defenders standing in it, or while another player holds or reserves the controller:
 * its creeps stay home and none are spawned. Danger or an invader core sends remote defenders first.
 */
import { bodyCost, buildBody, remoteDefenderBody } from "./body";
import { addForce, defenseHolds, forceOf, NO_FORCE, remoteDefendersWanted, type Force } from "./threat";
import { byId, roomLandmarks } from "./core/cache";
import { isEnabled } from "./core/features";
import { log } from "./core/log";
import { roomMatrix } from "./core/move";
import { checkVersion, CURRENT_VERSION, takeReplan } from "./construction/version";

export type RemoteRole = "remote_miner" | "remote_hauler" | "reserver" | "remote_defender";

/** Path length assumed before a remote source was seen. */
export const DEFAULT_DISTANCE = 50;
/** Reservation ticks to keep at least (max 5000); a reserver is sent below this. */
export const RESERVE_TOP = 4000;
/** How long a room stays unsafe after a foreign owner or reservation was seen (then a miner looks again). */
export const TAKEN_RECHECK = 5000;

/** Remote miner: 6 WORK (5 saturate a reserved source, 1 for building and repairing its container), 1 CARRY, 1 MOVE per 2 other parts (no roads). Pure. */
export function remoteMinerBody(energy: number): BodyPartConstant[] {
  for (let work = 6; work >= 2; work--) {
    const move = Math.ceil((work + 1) / 2);
    const body: BodyPartConstant[] = [...Array<BodyPartConstant>(work).fill(WORK), CARRY, ...Array<BodyPartConstant>(move).fill(MOVE)];
    if (bodyCost(body) <= energy) return body;
  }
  return [];
}

/** Reserver: 2 CLAIM + 2 MOVE (1 CLAIM only offsets the reservation's own decay, so it is never worth it). Pure. */
export function reserverBody(energy: number): BodyPartConstant[] {
  const body: BodyPartConstant[] = [CLAIM, CLAIM, MOVE, MOVE];
  return bodyCost(body) <= energy ? body : [];
}

/** Remote hauler: 1 WORK (builds and repairs the remote road on its way home) + 1 MOVE, then CARRY+MOVE pairs. Pure. */
export function remoteHaulerBody(energy: number): BodyPartConstant[] {
  const pairs = buildBody([CARRY, MOVE], energy - BODYPART_COST[WORK] - BODYPART_COST[MOVE], 16);
  return pairs.length > 0 ? [WORK, ...pairs, MOVE] : [];
}

/** CARRY parts to move `rate` energy/tick over `distance` tiles (round trip plus loading). Pure. */
export function remoteCarry(distance: number, rate: number): number {
  return Math.ceil((rate * (2 * distance + 10)) / CARRY_CAPACITY);
}

export interface RemoteSourceInfo {
  id: string;
  /** Path length from the home spawn. */
  d: number;
  /** Remote miners on it that will not need a replacement yet. */
  miners: number;
}

/** Spawn-time view of one remote room. Pure input for `remoteRequest`. */
export interface RemoteInfo {
  room: string;
  unsafe: boolean;
  /** Another player holds or reserves the controller (no creeps at all, defenders included). */
  taken?: boolean;
  /** Enemy force last seen and still alive (NO_FORCE when none). */
  danger?: Force;
  /** Invader core seen. */
  core?: boolean;
  /** Remote defenders going to or in this room that will not need a replacement yet. */
  defenders?: number;
  /** Their summed force. */
  defense?: Force;
  /** Known sources (empty until the room was seen). */
  sources: RemoteSourceInfo[];
  /** Remote miners going to this room that will not need a replacement yet (with or without a source). */
  miners: number;
  haulers: number;
  /** Reservers that will not need a replacement yet. */
  reservers: number;
  /** Our reservation ticks left (0 when not reserved by us or unknown). */
  reserved: number;
  /** Energy left to loot in abandoned hostile structures (last seen). */
  loot: number;
}

export interface RemoteSpawn {
  role: RemoteRole;
  body: BodyPartConstant[];
  task?: CreepTask;
}

/** Most extra haulers for loot on top of the mining haulers. */
export const LOOT_HAULERS_MAX = 4;

/**
 * Extra haulers for loot: enough to carry `loot` home within half a hauler life over the room's mean source distance,
 * at most `LOOT_HAULERS_MAX`; none under 1000 loot. Pure.
 */
export function lootHaulers(r: RemoteInfo, carryPerHauler: number): number {
  if (r.loot < 1000 || carryPerHauler <= 0) return 0;
  const d = r.sources.length > 0 ? r.sources.reduce((sum, s) => sum + s.d, 0) / r.sources.length : 50;
  const trips = Math.max(1, Math.floor((CREEP_LIFE_TIME / 2 - d) / (2 * d + 10)));
  return Math.min(LOOT_HAULERS_MAX, Math.max(1, Math.ceil(r.loot / (trips * carryPerHauler * CARRY_CAPACITY))));
}

/**
 * Remote haulers wanted: enough CARRY for every mined source (10/tick reserved, 5 unreserved; at most 2 per source + 1),
 * plus `lootHaulers` while loot waits. Pure.
 */
export function remoteHaulersWanted(r: RemoteInfo, carryPerHauler: number): number {
  const rate = r.reserved > 0 ? 10 : 5;
  const carry = r.sources.filter((s) => s.miners > 0).reduce((sum, s) => sum + remoteCarry(s.d, rate), 0);
  const cap = 2 * Math.max(1, r.sources.length) + 1;
  return Math.min(cap, Math.ceil(carry / Math.max(1, carryPerHauler))) + lootHaulers(r, carryPerHauler);
}

/**
 * Next remote creep for this room: remote defenders while the danger beats the defense (or for an invader core), then
 * a miner per source (one scout-miner before the room was seen), the first hauler, a reserver when the reservation
 * runs low, then the rest of the haulers. Nothing while another player holds the room; no economy creeps while it is
 * unsafe. Pure.
 */
export function remoteRequest(r: RemoteInfo, capacity: number, now: number): RemoteSpawn | null {
  if (r.taken) return null;
  const guard = remoteDefenderBody(capacity);
  if (guard.length > 0 && remoteDefendersWanted(r.danger ?? NO_FORCE, r.core ?? false, r.defense ?? NO_FORCE, r.defenders ?? 0, forceOf(guard.map((type) => ({ type, hits: 100 })))) > 0) {
    return { role: "remote_defender", body: guard, task: { type: "remote_defend", room: r.room, since: now } };
  }
  if (r.unsafe) return null;
  const minerBody = remoteMinerBody(capacity);
  if (r.sources.length === 0) {
    return r.miners === 0 && minerBody.length > 0 ? { role: "remote_miner", body: minerBody, task: { type: "remote_mine", room: r.room, since: now } } : null;
  }
  const free = r.sources.find((s) => s.miners === 0);
  if (free && minerBody.length > 0) {
    return { role: "remote_miner", body: minerBody, task: { type: "remote_mine", target: free.id, room: r.room, since: now } };
  }
  const hauler = remoteHaulerBody(capacity);
  const carry = hauler.filter((p) => p === CARRY).length;
  const wanted = remoteHaulersWanted(r, carry);
  if (r.haulers === 0 && wanted > 0) return { role: "remote_hauler", body: hauler };
  const reserver = reserverBody(capacity);
  if (reserver.length > 0 && r.reservers === 0 && r.reserved < RESERVE_TOP) {
    return { role: "reserver", body: reserver, task: { type: "reserve", room: r.room, since: now } };
  }
  if (r.haulers < wanted) return { role: "remote_hauler", body: hauler };
  return null;
}

// ---- live state ----

/** Another player held or reserved the room's controller recently. */
export function remoteTaken(room: string): boolean {
  const until = Memory.remotes?.[room]?.unsafeUntil;
  return until !== undefined && Game.time < until;
}

/** Enemy force last seen in a remote room and not yet gone (NO_FORCE when none). */
export function remoteDanger(room: string): Force {
  const d = Memory.remotes?.[room]?.danger;
  return d && Game.time < d.until ? d : NO_FORCE;
}

/** Per-tick heap cache of the remote defense standing in each room. */
const defenseCache: Record<string, { tick: number; force: Force }> = {};

/** Summed force of my remote defenders standing in `room` this tick (none when out of sight). */
export function remoteDefense(room: string): Force {
  const hit = defenseCache[room];
  if (hit && hit.tick === Game.time) return hit.force;
  const r = Game.rooms[room];
  const force = r ? addForce(...r.find(FIND_MY_CREEPS).filter((c) => c.memory.role === "remote_defender").map((c) => forceOf(c.body))) : NO_FORCE;
  defenseCache[room] = { tick: Game.time, force };
  return force;
}

/** The room is unsafe now: another player holds it, or the enemy force there beats the remote defenders in it. */
export function remoteUnsafe(room: string): boolean {
  return remoteTaken(room) || !defenseHolds(remoteDefense(room), remoteDanger(room));
}

/** Remote rooms of a home room (Memory toggle), if remote mining is enabled there. */
export function remotesOf(home: string): string[] {
  const room = Game.rooms[home];
  if (!room || !isEnabled(room, "remoteMining")) return [];
  return Memory.remoteRooms?.[home] ?? [];
}

/** Path length from the home spawn to a remote source (default before it was seen). */
export function sourceDistance(room: string, id?: string): number {
  const s = Memory.remotes?.[room]?.sources;
  const hit = id ? s?.find((x) => x.id === id) : undefined;
  if (hit) return hit.d;
  return s && s.length > 0 ? Math.max(...s.map((x) => x.d)) : DEFAULT_DISTANCE;
}

/** The remote room a remote hauler serves: one of its home's safe remotes, spread by name. */
export function remoteFor(creep: Creep): string | null {
  const safe = remotesOf(creep.memory.homeRoom).filter((r) => !remoteUnsafe(r));
  if (safe.length === 0) return null;
  let h = 0;
  for (const ch of creep.name) h = (h + ch.charCodeAt(0)) % 9973;
  return safe[h % safe.length];
}

/** Position to head for in a remote room: a source (the first, or `id`) or the room center. */
export function remoteGoal(room: string, id?: string): { pos: RoomPosition; range: number } {
  const s = Memory.remotes?.[room]?.sources;
  const src = (id ? s?.find((x) => x.id === id) : undefined) ?? s?.[0];
  return src ? { pos: new RoomPosition(src.x, src.y, room), range: 2 } : { pos: new RoomPosition(25, 25, room), range: 20 };
}

/** Path from `from` to `to` over at most the two rooms involved, unseen rooms by terrain. */
export function pathBetween(from: RoomPosition, to: RoomPosition, range: number): PathFinderPath {
  return PathFinder.search(
    from,
    { pos: to, range },
    {
      plainCost: 2,
      swampCost: 10,
      maxOps: 6000,
      roomCallback: (name) => (name === from.roomName || name === to.roomName ? (roomMatrix(name) ?? new PathFinder.CostMatrix()) : false),
    },
  );
}

/** Energy in a store structure that can be withdrawn: 0 when empty or under a hostile rampart (`covered`). Pure. */
export function lootableEnergy(s: { store?: unknown }, covered: boolean): number {
  if (covered || !s.store) return 0;
  return Math.max(0, (s.store as StoreDefinition)[RESOURCE_ENERGY] ?? 0);
}

/** Per-tick heap cache of loot targets by room (several creeps and the remote process ask in one tick). */
const lootCache: Record<string, { tick: number; list: AnyStructure[] }> = {};

/**
 * Hostile structures in a room with energy to loot and no hostile rampart on them (none while another player holds
 * the controller). One `find`, rampart tiles from the same list, cached for the tick.
 */
export function lootTargets(room: Room): AnyStructure[] {
  const hit = lootCache[room.name];
  if (hit && hit.tick === Game.time) return hit.list;
  const c = room.controller;
  let list: AnyStructure[] = [];
  if (!(c && ((c.owner && !c.my) || (c.reservation && c.reservation.username !== myName())))) {
    const all = room.find(FIND_HOSTILE_STRUCTURES);
    const ramparts = new Set<number>();
    for (const s of all) if (s.structureType === STRUCTURE_RAMPART) ramparts.add(s.pos.x * 50 + s.pos.y);
    list = all.filter((s) => lootableEnergy(s as { store?: unknown }, ramparts.has(s.pos.x * 50 + s.pos.y)) > 0);
  }
  lootCache[room.name] = { tick: Game.time, list };
  return list;
}

/** Ticks between scans of a remote room's loot and invader core (attackers are checked every tick). */
export const SCAN_INTERVAL = 20;
/** Last loot/core scan per remote room (heap; a global reset just scans again). */
const lastScan: Record<string, number> = {};
/** Invader core seen at the last scan, per remote room (heap). */
const coreSeen: Record<string, boolean> = {};

/** A loot/core scan is due: never scanned since the last global reset, or `SCAN_INTERVAL` ticks passed. Pure. */
export function scanDue(last: number | undefined, now: number): boolean {
  return last === undefined || now - last >= SCAN_INTERVAL;
}

let me = "";
function myName(): string {
  if (!me) {
    for (const r of Object.values(Game.rooms)) {
      if (r.controller?.my && r.controller.owner) {
        me = r.controller.owner.username;
        break;
      }
    }
  }
  return me;
}

/** Updates `Memory.remotes` for one visible remote room. */
function observe(room: Room, home: Room): void {
  const remotes = (Memory.remotes ??= {});
  const mem = (remotes[room.name] ??= {});
  const spawn = home.find(FIND_MY_SPAWNS)[0];
  if (!mem.sources || mem.sources.length === 0) {
    mem.sources = room.find(FIND_SOURCES).map((s) => ({
      id: s.id,
      x: s.pos.x,
      y: s.pos.y,
      d: spawn ? pathBetween(spawn.pos, s.pos, 1).path.length : DEFAULT_DISTANCE,
    }));
    log.info("remote", `${room.name}: ${mem.sources.length} sources, distance ${mem.sources.map((s) => s.d).join("/")}`);
  }
  const c = room.controller;
  if (c && !mem.ctrl) mem.ctrl = { id: c.id, x: c.pos.x, y: c.pos.y };
  const mine = myName();
  mem.reserved = c?.reservation?.username === mine ? c.reservation.ticksToEnd : 0;
  mem.seen = Game.time;
  if (scanDue(lastScan[room.name], Game.time)) {
    lastScan[room.name] = Game.time;
    mem.loot =
      lootTargets(room).reduce((sum, s) => sum + lootableEnergy(s as { store?: unknown }, false), 0) +
      room.find(FIND_RUINS).reduce((sum, r) => sum + r.store[RESOURCE_ENERGY], 0);
    coreSeen[room.name] = room.find(FIND_HOSTILE_STRUCTURES).some((s) => s.structureType === STRUCTURE_INVADER_CORE);
  }

  mem.core = coreSeen[room.name] ?? false;
  if (!mem.core) delete mem.core;

  const allies = Memory.allies ?? [];
  const enemies = room.find(FIND_HOSTILE_CREEPS).filter((h) => !allies.includes(h.owner.username));
  const danger = addForce(...enemies.map((h) => forceOf(h.body)));
  if (danger.dps > 0) {
    const until = Game.time + Math.max(...enemies.map((h) => h.ticksToLive ?? CREEP_LIFE_TIME));
    mem.danger = { dps: danger.dps, heal: danger.heal, hits: danger.hits, until };
  } else delete mem.danger;

  // Invaders reserve the controller under their core: not a player, so the defenders and the reserver clear it.
  const foreign = !!c && ((!!c.owner && !c.my) || (!!c.reservation && c.reservation.username !== mine && c.reservation.username !== "Invader"));
  if (foreign) {
    if (!remoteTaken(room.name)) log.warn("remote", `${room.name}: held by another player; remote creeps go home until ${Game.time + TAKEN_RECHECK}`);
    mem.unsafeUntil = Math.max(mem.unsafeUntil ?? 0, Game.time + TAKEN_RECHECK);
  } else if (mem.unsafeUntil !== undefined) delete mem.unsafeUntil;

  const unsafe = remoteUnsafe(room.name);
  if (unsafe !== (wasUnsafe[room.name] ?? false)) {
    const d = remoteDanger(room.name);
    const def = remoteDefense(room.name);
    if (unsafe) log.warn("remote", `${room.name}: unsafe: ${enemies.length} enemies (${enemies[0]?.owner.username ?? "?"}, ${d.dps} dps, ${d.heal} heal, ${d.hits} hits) beat defense (${def.dps} dps, ${def.hits} hits); remote creeps go home`);
    else log.info("remote", `${room.name}: safe again (danger ${d.dps} dps vs defense ${def.dps} dps)`);
    wasUnsafe[room.name] = unsafe;
  }
}

/** Last unsafe state logged per remote room (heap). */
const wasUnsafe: Record<string, boolean> = {};

/** Remote rooms planned since the last global reset (the first visible tick after a reset plans at once). */
const roadsPlanned = new Set<string>();
/** Ticks between remote road plans. */
const ROAD_PLAN_EVERY = 500;
/** Road sites are placed in the home room only this close to its edge (its exit roads cover the rest). */
export const HOME_EDGE_BAND = 5;
/** Leave this many of the 100 construction sites for everything else. */
const SITE_LIMIT = 60;

/**
 * Tiles of a home-to-remote path that get a road: every tile in other rooms and home tiles within `HOME_EDGE_BAND`
 * of the edge, never the exit tiles themselves (nothing can be built there; the roads on both sides end next to the
 * exit tile the path crosses, so the road is continuous apart from that one step). Pure.
 */
export function remoteRoadTiles<T extends { x: number; y: number; roomName: string }>(path: T[], home: string): T[] {
  const edgeDist = (p: T) => Math.min(p.x, p.y, 49 - p.x, 49 - p.y);
  return path.filter((p) => edgeDist(p) > 0 && (p.roomName !== home || edgeDist(p) < HOME_EDGE_BAND));
}

/** Road sites along the path from home storage (or spawn) to each remote source container. */
function planRoads(remote: Room, home: Room): void {
  const start = home.storage ?? home.find(FIND_MY_SPAWNS)[0];
  if (!start || !isEnabled(home, "remoteRoads")) return;
  let sites = Object.keys(Game.constructionSites).length;
  const lm = roomLandmarks(remote);
  for (const s of Memory.remotes?.[remote.name]?.sources ?? []) {
    const box = byId(lm.sourceContainers[s.id]);
    if (!box) continue;
    const tiles = remoteRoadTiles(pathBetween(start.pos, box.pos, 1).path, home.name);
    for (const p of tiles) {
      if (sites >= SITE_LIMIT) return;
      const room = Game.rooms[p.roomName];
      if (!room) continue;
      const taken = room.lookForAt(LOOK_STRUCTURES, p.x, p.y).some((o) => o.structureType === STRUCTURE_ROAD) || room.lookForAt(LOOK_CONSTRUCTION_SITES, p.x, p.y).length > 0;
      if (taken) continue;
      if (room.createConstructionSite(p.x, p.y, STRUCTURE_ROAD) === OK) sites++;
    }
  }
}

/** Remote rooms on an incompatible planner version already warned about since the last global reset. */
const versionWarned = new Set<string>();

/**
 * Remote room planner version (`Memory.remotes[room].ver`, set when first seen): brings it to the current minor and
 * says whether road planning may run there. A replan by hand (`Memory.replanRooms`) takes the current version.
 */
function remoteVersionOk(room: string): boolean {
  const mem = ((Memory.remotes ??= {})[room] ??= {});
  if (takeReplan(room) || !mem.ver) {
    if (mem.ver) log.info("remote", `${room}: replanning by hand (was ${mem.ver})`);
    mem.ver = CURRENT_VERSION;
    roadsPlanned.delete(room);
  }
  const check = checkVersion(mem.ver);
  if (check.kind === "current") return true;
  if (check.kind === "incompatible") {
    if (!versionWarned.has(room)) {
      versionWarned.add(room);
      log.warn("remote", `${room}: planned with ${mem.ver}, planner is ${CURRENT_VERSION} (incompatible): no road sites; Memory.replanRooms = ["${room}"] to replan`);
    }
    return false;
  }
  log.info("remote", `${room}: plan ${mem.ver} -> ${CURRENT_VERSION}`);
  if (check.redo.includes("remoteRoads")) roadsPlanned.delete(room);
  mem.ver = CURRENT_VERSION;
  return true;
}

/** Remote process: refreshes the state of every visible remote room; drops state of rooms no longer listed. */
export function runRemotes(): void {
  const listed = new Set<string>();
  for (const home of Object.keys(Memory.remoteRooms ?? {})) {
    const homeRoom = Game.rooms[home];
    for (const r of remotesOf(home)) {
      listed.add(r);
      const room = Game.rooms[r];
      if (room && homeRoom) {
        observe(room, homeRoom);
        if (remoteVersionOk(r) && (Game.time % ROAD_PLAN_EVERY === 13 || !roadsPlanned.has(r)) && !remoteUnsafe(r)) {
          roadsPlanned.add(r);
          planRoads(room, homeRoom);
        }
      }
    }
  }
  for (const r of Object.keys(Memory.remotes ?? {})) if (!listed.has(r)) delete Memory.remotes![r];
}

/** Spawn-time census of a home room's remotes, from its creeps. */
export function remoteCensus(home: string, creeps: Creep[]): RemoteInfo[] {
  return remotesOf(home).map((room): RemoteInfo => {
    const mem = Memory.remotes?.[room];
    const minersHere = creeps.filter((c) => c.memory.role === "remote_miner" && c.memory.currentTask?.room === room);
    const alive = (c: Creep, lead: number) => c.spawning || c.ticksToLive === undefined || c.ticksToLive > lead;
    const minerLead = (c: Creep, id?: string) => c.body.length * 3 + sourceDistance(room, id) + 50;
    const sources = (mem?.sources ?? []).map((s) => ({
      id: s.id,
      d: s.d,
      miners: minersHere.filter((c) => c.memory.currentTask?.target === s.id && alive(c, minerLead(c, s.id))).length,
    }));
    const guards = creeps.filter(
      (c) => c.memory.role === "remote_defender" && c.memory.currentTask?.room === room && alive(c, c.body.length * 3 + sourceDistance(room)),
    );
    return {
      room,
      unsafe: remoteUnsafe(room),
      taken: remoteTaken(room),
      danger: remoteDanger(room),
      core: mem?.core ?? false,
      defenders: guards.length,
      defense: addForce(...guards.map((c) => forceOf(c.body))),
      sources,
      miners: minersHere.filter((c) => alive(c, minerLead(c, c.memory.currentTask?.target))).length,
      haulers: creeps.filter((c) => c.memory.role === "remote_hauler" && remoteFor(c) === room).length,
      reservers: creeps.filter(
        (c) => c.memory.role === "reserver" && c.memory.currentTask?.room === room && alive(c, c.body.length * 3 + sourceDistance(room) + 20),
      ).length,
      reserved: Math.max(0, (mem?.reserved ?? 0) - (Game.time - (mem?.seen ?? Game.time))),
      loot: mem?.loot ?? 0,
    };
  });
}

/** Next remote creep for a home room, over its remotes in listed order. */
export function nextRemoteSpawn(home: string, creeps: Creep[], capacity: number): RemoteSpawn | null {
  for (const r of remoteCensus(home, creeps)) {
    const req = remoteRequest(r, capacity, Game.time);
    if (req) return req;
  }
  return null;
}
