/**
 * Raid squad (manual offense): `Memory.raid` sends `size` melee raiders from `home` to `room`. They gather in the
 * rally room, enter together once the target cannot safe mode (or at `notBefore`), kill creeps and smash every
 * structure not covered by a rampart, and pull back to the rally room while towers there have energy, a safe mode is
 * on or still possible, or they are hurt. Spawned only until the squad launches; no reinforcements.
 */
import { buildBody } from "./body";
import { log } from "./core/log";
import { go } from "./core/move";
import { runTask, setTask } from "./tasks";
import { standNear } from "./parking";

/** Pause after a retreat before the squad tries the target room again. */
export const RETREAT_TICKS = 300;
/** A raider below this share of its hits goes home to be recycled (no healers yet). */
export const HURT_SHARE = 0.4;

/** Melee raider: [ATTACK, MOVE] pairs (1 MOVE per part), ATTACK first so damage eats the front and it keeps moving. Pure. */
export function raiderBody(energy: number): BodyPartConstant[] {
  const pairs = buildBody([ATTACK, MOVE], energy, 25);
  return [...pairs.filter((p) => p === ATTACK), ...pairs.filter((p) => p === MOVE)];
}

/** Raiders spawn this many ticks before `notBefore`, so they do not age out while waiting at the rally room. */
export const SPAWN_LEAD = 400;

/** Raiders still to spawn: none once launched or done or too early before `notBefore`, else up to `size` (default 2). Pure. */
export function raidersWanted(raid: RaidMemory, alive: number, now = 0): number {
  if (raid.launched || raid.done) return 0;
  if (raid.notBefore !== undefined && now < raid.notBefore - SPAWN_LEAD) return 0;
  return Math.max(0, (raid.size ?? 2) - alive);
}

export interface ControllerSafeMode {
  level: number;
  safeModeAvailable: number;
  safeMode?: number;
  safeModeCooldown?: number;
  upgradeBlocked?: number;
  ticksToDowngrade?: number;
}

/**
 * Can the owner start a safe mode right now? Mirrors the engine's activateSafeMode checks: one left, no cooldown,
 * upgrades not blocked, and the downgrade timer at or above half the level's timer minus 5000. Pure.
 */
export function safeModePossible(c: ControllerSafeMode): boolean {
  if (c.safeMode) return true;
  if (c.safeModeAvailable <= 0) return false;
  if ((c.safeModeCooldown ?? 0) > 0 || (c.upgradeBlocked ?? 0) > 0) return false;
  const full = CONTROLLER_DOWNGRADE[c.level] ?? 0;
  return (c.ticksToDowngrade ?? Infinity) >= full / 2 - CONTROLLER_DOWNGRADE_SAFEMODE_THRESHOLD;
}

/** Towers that can still fire (one shot costs TOWER_ENERGY_COST). Pure. */
export function towersHot(energies: readonly number[]): boolean {
  return energies.some((e) => e >= TOWER_ENERGY_COST);
}

export interface RaidCandidate {
  id: string;
  /** "creep" or a structure type. */
  kind: string;
  x: number;
  y: number;
  /** Creep with ATTACK, RANGED_ATTACK or HEAL. */
  dangerous?: boolean;
  /** Structure under a rampart (the rampart takes the hits first). */
  covered?: boolean;
}

/** Never attacked: barriers (too many hits for now) and neutral or indestructible objects. */
const SKIP = new Set<string>(["rampart", "constructedWall", "controller", "road", "container", "keeperLair", "portal", "extractor"]);

/**
 * Attack order: armed creeps, then spawns and invader cores, towers, other creeps, extensions, the rest, and storage
 * and terminal last (their ruins keep the store for looting). Covered structures are skipped. Pure.
 */
export function raidRank(c: RaidCandidate): number {
  if (c.kind === "creep") return c.dangerous ? 0 : 3;
  if (c.covered || SKIP.has(c.kind)) return -1;
  if (c.kind === "spawn" || c.kind === "invaderCore") return 1;
  if (c.kind === "tower") return 2;
  if (c.kind === "extension") return 4;
  if (c.kind === "storage" || c.kind === "terminal") return 6;
  return 5;
}

/** Best target: lowest rank, then closest to `self`. Null: nothing left to hit. Pure. */
export function pickRaidTarget(cands: readonly RaidCandidate[], self: { x: number; y: number }): RaidCandidate | null {
  let best: RaidCandidate | null = null;
  let bestKey: [number, number] = [Infinity, Infinity];
  for (const c of cands) {
    const rank = raidRank(c);
    if (rank < 0) continue;
    const d = Math.max(Math.abs(c.x - self.x), Math.abs(c.y - self.y));
    if (rank < bestKey[0] || (rank === bestKey[0] && d < bestKey[1])) {
      best = c;
      bestKey = [rank, d];
    }
  }
  return best;
}

const ARMED = new Set<BodyPartConstant>([ATTACK, RANGED_ATTACK, HEAL]);

function hostile(owner: { username: string } | undefined): boolean {
  return !!owner && !(Memory.allies ?? []).includes(owner.username);
}

/** Targets in a room I can see. */
function candidates(room: Room): RaidCandidate[] {
  const out: RaidCandidate[] = [];
  for (const c of room.find(FIND_HOSTILE_CREEPS)) {
    if (!hostile(c.owner)) continue;
    out.push({ id: c.id, kind: "creep", x: c.pos.x, y: c.pos.y, dangerous: c.body.some((p) => p.hits > 0 && ARMED.has(p.type)) });
  }
  const covered = new Set<string>();
  for (const s of room.find(FIND_STRUCTURES)) if (s.structureType === STRUCTURE_RAMPART && !s.my && !s.isPublic) covered.add(`${s.pos.x},${s.pos.y}`);
  for (const s of room.find(FIND_HOSTILE_STRUCTURES)) {
    if (!hostile(s.owner)) continue;
    out.push({ id: s.id, kind: s.structureType, x: s.pos.x, y: s.pos.y, covered: covered.has(`${s.pos.x},${s.pos.y}`) });
  }
  return out;
}

/** Heap: things already logged, so each event is one WARN line. */
const said = new Set<string>();
function warnOnce(key: string, msg: string): void {
  if (said.has(key)) return;
  said.add(key);
  log.warn("raid", msg);
}

function raiders(raid: RaidMemory): Creep[] {
  return Object.values(Game.creeps).filter((c) => c.memory.role === "raider" && c.memory.homeRoom === raid.home && c.memory.currentTask?.type !== "recycle_self");
}

/** Spawn request for a home room, or null. */
export function raidSpawn(home: string, capacity: number): { role: "raider"; body: BodyPartConstant[] } | null {
  const raid = Memory.raid;
  if (!raid || raid.home !== home) return null;
  if (raidersWanted(raid, raiders(raid).length, Game.time) === 0) return null;
  return { role: "raider", body: raiderBody(capacity) };
}

function center(room: string): RoomPosition {
  return new RoomPosition(25, 25, room);
}

function goHomeAndRecycle(creep: Creep, reason: string): void {
  const spawn = Game.rooms[creep.memory.homeRoom]?.find(FIND_MY_SPAWNS)[0];
  if (spawn) {
    setTask(creep, "recycle_self", spawn, { reason });
    runTask(creep);
  }
}

/** Why the squad must not stay in the target room now, or null. */
function dangerIn(room: Room): string | null {
  const ctrl = room.controller;
  if (ctrl?.owner && !ctrl.my) {
    if (ctrl.safeMode) return "safe mode on";
    if (!Memory.raid?.ignoreSafeMode && safeModePossible({ ...ctrl, safeModeAvailable: ctrl.safeModeAvailable ?? 0 })) return "safe mode still possible";
  }
  const towers = room
    .find(FIND_HOSTILE_STRUCTURES)
    .filter((s): s is StructureTower => s.structureType === STRUCTURE_TOWER && hostile(s.owner));
  if (towersHot(towers.map((t) => t.store[RESOURCE_ENERGY]))) return "towers have energy";
  return null;
}

/** One tick of a raider. */
export function raider(creep: Creep): void {
  const raid = Memory.raid;
  if (!raid || raid.home !== creep.memory.homeRoom || raid.done) {
    goHomeAndRecycle(creep, "raid over");
    return;
  }
  if (creep.hits < creep.hitsMax * HURT_SHARE) {
    warnOnce(`hurt:${creep.name}`, `${creep.name} hurt (${creep.hits}/${creep.hitsMax}) in ${creep.room.name}, going home`);
    goHomeAndRecycle(creep, "hurt");
    return;
  }
  const rally = raid.rally ?? raid.home;

  if (!raid.launched) {
    if (creep.room.name !== rally) {
      go(creep, center(rally), { range: 20 });
      return;
    }
    standNear(creep, center(rally), 3);
    const squad = raiders(raid);
    const ready = squad.length >= (raid.size ?? 2) && squad.every((c) => !c.spawning && c.room.name === rally);
    if (ready && Game.time >= (raid.notBefore ?? 0)) {
      raid.launched = Game.time;
      log.warn("raid", `squad of ${squad.length} launched from ${rally} to ${raid.room}`);
    }
    return;
  }

  // Launched: hold back at the rally room after a retreat.
  if ((raid.holdUntil ?? 0) > Game.time) {
    standNear(creep, center(rally), 3);
    return;
  }
  if (creep.room.name !== raid.room) {
    go(creep, center(raid.room), { range: 22 });
    return;
  }
  const danger = dangerIn(creep.room);
  if (danger) {
    raid.holdUntil = Game.time + RETREAT_TICKS;
    log.warn("raid", `pulling back from ${raid.room}: ${danger}`);
    go(creep, center(rally), { range: 3 });
    return;
  }
  const cands = candidates(creep.room);
  const target = pickRaidTarget(cands, creep.pos);
  if (!target) {
    raid.done = Game.time;
    log.warn("raid", `${raid.room} cleared: nothing left outside ramparts`);
    return;
  }
  const obj = Game.getObjectById(target.id as Id<Creep | Structure>);
  if (!obj) return;
  if (creep.pos.isNearTo(obj)) {
    creep.attack(obj);
    return;
  }
  // On the way: hit whatever valid target is adjacent.
  const near = cands.find((c) => raidRank(c) >= 0 && Math.max(Math.abs(c.x - creep.pos.x), Math.abs(c.y - creep.pos.y)) <= 1);
  const nearObj = near && Game.getObjectById(near.id as Id<Creep | Structure>);
  if (nearObj) creep.attack(nearObj);
  go(creep, obj, { range: 1 });
}
