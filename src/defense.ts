import { safeModeTried } from "./history";
import { structures } from "./core/cache";
import { log } from "./core/log";
import { wallsToDismantle } from "./construction";
import { barrierGoal, barriers, roomBarrierTarget } from "./barriers";
import {
  type Hostile,
  healPower,
  isDangerous,
  pickAttack,
  range,
  relation,
  TOWER_HEAL,
  TOWER_REPAIR,
  type ThreatInfo,
  towerPower,
} from "./threat";

/** This tick's threat per owned room, for spawning and defenders: dangerous enemy ids and the focus-fire pick. */
export interface RoomThreat extends ThreatInfo {
  time: number;
  /** Ids of dangerous enemies. */
  ids: string[];
  /** Dangerous enemy the towers (and defenders) focus, if towers can hurt one. */
  focus?: string;
}
const threats: Record<string, RoomThreat> = {};

/** The room's threat as of this tick (the defense process runs before spawning and creeps), or undefined. */
export function roomThreat(name: string): RoomThreat | undefined {
  const t = threats[name];
  return t && t.time === Game.time ? t : undefined;
}

/** Ticks between nuke scans; nukes fly 50,000 ticks, so this is plenty. */
const NUKE_SCAN_INTERVAL = 100;

/** Logs incoming nukes as warnings and records them in room memory and stats for the emergency check. */
export function scanNukes(): void {
  if (Game.time % NUKE_SCAN_INTERVAL !== 0) return;
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my) continue;
    const mem = (Memory.rooms[room.name] ??= {});
    const nukes = room.find(FIND_NUKES);
    if (nukes.length === 0) {
      delete mem.nukes;
      continue;
    }
    mem.nukes = nukes.map((n) => `${n.pos.x},${n.pos.y},${Game.time + n.timeToLand},${n.launchRoomName}`);
    for (const n of nukes) {
      log.warn(
        "defense",
        `${room.name}: NUKE from ${n.launchRoomName} lands at ${n.pos.x},${n.pos.y} on tick ${Game.time + n.timeToLand} (in ${n.timeToLand})`,
      );
    }
  }
}

/** Hostile ids already reported per room, and the tick the room was first seen occupied (heap). */
const sightings: Record<string, { ids: Set<string>; since: number }> = {};

/** "2W 1C 3M" style body summary. Pure. */
export function bodySummary(body: readonly { type: string; boost?: string | number }[]): string {
  const counts = new Map<string, number>();
  let boosted = 0;
  for (const p of body) {
    counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
    if (p.boost) boosted++;
  }
  const short: Record<string, string> = {
    work: "W", carry: "C", move: "M", attack: "A", ranged_attack: "R", heal: "H", claim: "CL", tough: "T",
  };
  const parts = [...counts].map(([t, n]) => `${n}${short[t] ?? t}`).join(" ");
  return boosted ? `${parts} (${boosted} boosted)` : parts;
}

/** Logs each new hostile once as WARN (reaches the segment 92 ring), and the room clearing as INFO. */
function reportHostiles(room: Room, hostiles: (Creep | PowerCreep)[]): void {
  const seen = (sightings[room.name] ??= { ids: new Set(), since: Game.time });
  if (hostiles.length === 0) {
    if (seen.ids.size > 0) log.info("defense", `${room.name}: clear of hostiles after ${Game.time - seen.since} ticks`);
    seen.ids.clear();
    return;
  }
  if (seen.ids.size === 0) seen.since = Game.time;
  const fresh = hostiles.filter((h) => !seen.ids.has(h.id));
  if (fresh.length === 0) return;
  for (const h of fresh) seen.ids.add(h.id);
  const lines = fresh.map(
    (h) => `${h.owner.username} [${"body" in h ? bodySummary(h.body) : `power creep L${h.level}`}] at ${h.pos.x},${h.pos.y}`,
  );
  log.warn("defense", `${room.name}: hostile ${lines.join("; ")}`);
}

/**
 * Removes leftover walls in no barrier line with `destroy()` (allowed for any structure in an owned room;
 * no creep time, no energy back; refused while hostiles are in the room). Every 100 ticks.
 */
export function clearStrayWalls(): void {
  if (Game.time % 100 !== 50) return;
  for (const room of Object.values(Game.rooms)) {
    if (!room.controller?.my || room.find(FIND_HOSTILE_CREEPS).length > 0) continue;
    for (const w of wallsToDismantle(room)) {
      const res = w.destroy();
      log.info("defense", `${room.name}: destroyed stray wall at ${w.pos.x},${w.pos.y} -> ${res}`);
    }
  }
}


// ---------------------------------------------------------------------------------------------------------------
// Room mode: DEFENSE while enemies are around or something was attacked, PEACE otherwise (Memory.rooms[r].defense
// holds the tick DEFENSE started). See the Defense-and-survival wiki page for the rules.

/** DEFENSE lasts at least this long. */
export const DEFENSE_MIN_TICKS = 100;
/** DEFENSE ends only once towers, spawns and barriers are back at this share of their goal. */
export const DEFENSE_END_SHARE = 0.8;

/** My username (owner of any owned controller), cached in the heap. */
let myName = "";
function me(): string {
  if (!myName) {
    for (const r of Object.values(Game.rooms)) {
      if (r.controller?.my && r.controller.owner) {
        myName = r.controller.owner.username;
        break;
      }
    }
  }
  return myName;
}

const allies = (): string[] => Memory.allies ?? [];

/** Room is in DEFENSE mode (read from Memory, so it holds from the previous tick before the defense process runs). */
export function inDefense(room: Room | string): boolean {
  const name = typeof room === "string" ? room : room.name;
  return Memory.rooms?.[name]?.defense !== undefined;
}

/** Decaying structures: roads, containers, ramparts. Damage to anything else starts DEFENSE. */
const DECAYING = new Set<string>(["road", "container", "rampart"]);

/** Drops a player from `Memory.allies` for attacking this room. */
function betray(room: Room, owner: string, what: string): void {
  const list = allies();
  if (!list.includes(owner)) return;
  Memory.allies = list.filter((a) => a !== owner);
  log.warn("defense", `${room.name}: ally ${owner} ${what}; removed from Memory.allies`);
}

const ownerOf = (id: string): string | undefined =>
  (Game.getObjectById(id as Id<Creep>) as { owner?: { username: string } } | null)?.owner?.username;

/**
 * Reads last tick's event log: attacks on the controller or on non-decaying structures (start DEFENSE; an ally
 * doing it stops being one), and creeps of mine attacking (their targets get focus fire).
 */
function scanEvents(room: Room): { attacked: boolean; focused: Set<string> } {
  const focused = new Set<string>();
  let attacked = false;
  for (const e of room.getEventLog()) {
    if (e.event === EVENT_ATTACK_CONTROLLER) {
      attacked = true;
      const owner = ownerOf(e.objectId);
      if (owner) betray(room, owner, "attacked the controller");
    } else if (e.event === EVENT_ATTACK) {
      const by = Game.getObjectById(e.objectId as Id<Creep>) as Creep | Structure | null;
      if (by && "body" in by && by.my) {
        focused.add(e.data.targetId);
        continue;
      }
      if (by && !("body" in by) && (by as OwnedStructure).my) continue; // my towers
      const target = Game.getObjectById(e.data.targetId as Id<Structure>);
      if (target && ("body" in target || DECAYING.has((target as Structure).structureType))) continue;
      if (target && "level" in target && "className" in target) continue; // a power creep
      attacked = true;
      const owner = by && "owner" in by ? (by as Creep).owner.username : undefined;
      if (owner) betray(room, owner, `damaged ${target ? (target as Structure).structureType : "a structure"}`);
    }
  }
  return { attacked, focused };
}

/** Towers and spawns, and barriers, are all at `share` of their goal or more. */
function defensesRepaired(room: Room, share: number): boolean {
  for (const s of coreStructures(room)) if (s.hits < s.hitsMax * share) return false;
  if (roomBarrierTarget(room) <= 0) return true;
  const goal = barrierGoal(room);
  for (const b of barriers(room)) if (b.hits < goal(b) * share) return false;
  return true;
}

function updateMode(room: Room, enemies: number, attacked: boolean): boolean {
  const mem = (Memory.rooms[room.name] ??= {});
  if (enemies > 0 || attacked) {
    if (mem.defense === undefined) {
      mem.defense = Game.time;
      log.info("defense", `${room.name}: DEFENSE mode (${enemies} enemies${attacked ? ", attacked" : ""})`);
    }
    return true;
  }
  if (mem.defense === undefined) return false;
  if (Game.time - mem.defense < DEFENSE_MIN_TICKS || !defensesRepaired(room, DEFENSE_END_SHARE)) return true;
  log.info("defense", `${room.name}: PEACE mode after ${Game.time - mem.defense} ticks of DEFENSE`);
  delete mem.defense;
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Towers: each walks its mode's ordered steps and does the first that yields an action. Attack targets are one
// per room (focus fire), picked fresh each tick; heal and repair targets are locked per tower for LOCK_TICKS.

/** Heal and repair targets are kept this long before the step searches again. */
const LOCK_TICKS = 10;
/** Below this energy share a tower in DEFENSE keeps the rest for fighting. */
const RESERVE_SHARE = 0.5;
/** Critical repair: towers, spawns and barriers below this share of their goal, repaired up to it. */
const CRITICAL_SHARE = 0.1;
/** Towers repair barriers to the full goal only this close (output falls with range: 800 at 5, 200 at 20). */
const FULL_REPAIR_RANGE = 10;
/** Close to a tower, spawn or controller: tower attack is at full power within this range. */
const CLOSE_RANGE = 5;
/** WARN about holding fire at most this often. */
const HOLD_FIRE_WARN_EVERY = 20;

type Living = Creep | PowerCreep;

interface Ctx {
  room: Room;
  towers: StructureTower[];
  pts: { x: number; y: number }[];
  enemies: Living[];
  hostiles: Hostile[];
  dangerous: Hostile[];
  friends: Living[];
  focused: Set<string>;
  /** Attack picks per tier, once per tick. */
  picks: Map<string, Hostile | null>;
  /** Hits towers already add to a target this tick, so the next tower does not overheal or overrepair. */
  gained: Map<string, number>;
}

type Action = { kind: "attack" | "heal" | "repair"; target: Living | Structure } | "stop" | null;
type Step = { key: string; run: (c: Ctx, t: StructureTower) => Action };

const locks: Record<string, { key: string; id: string; until: number }> = {};

function coreStructures(room: Room): Structure[] {
  return [
    ...structures<StructureTower>(room, STRUCTURE_TOWER).filter((s) => s.my),
    ...structures<StructureSpawn>(room, STRUCTURE_SPAWN).filter((s) => s.my),
  ];
}

function toHostile(c: Living): Hostile {
  return { id: c.id, x: c.pos.x, y: c.pos.y, hits: c.hits, body: "body" in c ? c.body : [] };
}

const near = (a: { x: number; y: number }, pts: { x: number; y: number }[]): boolean =>
  pts.some((p) => range(a, p) <= CLOSE_RANGE);

function attackStep(key: string, pool: (c: Ctx) => Hostile[]): Step {
  return {
    key,
    run(c) {
      let pick = c.picks.get(key);
      if (pick === undefined) {
        const cands = pool(c);
        pick = cands.length ? pickAttack(c.pts, cands, c.hostiles, c.focused) : null;
        c.picks.set(key, pick);
      }
      const target = pick && c.enemies.find((e) => e.id === pick!.id);
      return target ? { kind: "attack", target } : null;
    },
  };
}

type Hurt = { hits: number; hitsMax: number; id: string; pos: RoomPosition };

/**
 * Heal or repair the candidate with the lowest share of its goal, among those still below it (counting what
 * other towers add this tick). The pick is locked to the tower for LOCK_TICKS or until it reaches its goal.
 */
function mendStep<T extends Hurt>(
  key: string,
  kind: "heal" | "repair",
  pool: (c: Ctx, t: StructureTower) => T[],
  goal: (c: Ctx, x: T) => number,
): Step {
  const power = kind === "heal" ? TOWER_HEAL : TOWER_REPAIR;
  const left = (c: Ctx, x: T) => goal(c, x) - x.hits - (c.gained.get(x.id) ?? 0);
  const done = (c: Ctx, t: StructureTower, x: T) => {
    c.gained.set(x.id, (c.gained.get(x.id) ?? 0) + towerPower(power, t.pos.getRangeTo(x.pos)));
    return { kind, target: x as unknown as Living | Structure };
  };
  return {
    key,
    run(c, t) {
      const lock = locks[t.id];
      if (lock && lock.key === key && lock.until > Game.time) {
        const x = Game.getObjectById(lock.id as Id<Structure>) as unknown as T | null;
        if (x && x.pos.roomName === c.room.name && left(c, x) > 0) return done(c, t, x);
        delete locks[t.id];
      }
      let best: T | null = null;
      let bestShare = Infinity;
      for (const x of pool(c, t)) {
        const g = goal(c, x);
        if (g <= 0 || left(c, x) <= 0) continue;
        const share = (x.hits + (c.gained.get(x.id) ?? 0)) / g;
        if (share < bestShare) {
          best = x;
          bestShare = share;
        }
      }
      if (!best) return null;
      locks[t.id] = { key, id: best.id, until: Game.time + LOCK_TICKS };
      return done(c, t, best);
    },
  };
}

const COMBAT = new Set<string>(["attack", "ranged_attack", "heal"]);
const isCombat = (f: Living) => "body" in f && f.body.some((p) => COMBAT.has(p.type) && p.hits > 0);

/** Goal of a tower, spawn or barrier (room barrier target, inner lines a share of it); per tick per room. */
const goals: { time: number; room: string; fn: (s: Structure) => number } = { time: -1, room: "", fn: () => 0 };
function goalOf(room: Room, s: Structure): number {
  if (s.structureType === STRUCTURE_TOWER || s.structureType === STRUCTURE_SPAWN) return s.hitsMax;
  if (goals.time !== Game.time || goals.room !== room.name) {
    goals.time = Game.time;
    goals.room = room.name;
    goals.fn = barrierGoal(room);
  }
  return goals.fn(s);
}

const criticalCore = mendStep("core<10%", "repair", (c) => coreStructures(c.room), (_c, s) => s.hitsMax * CRITICAL_SHARE);
const criticalBarriers = mendStep(
  "barrier<10%",
  "repair",
  (c) => (roomBarrierTarget(c.room) > 0 ? barriers(c.room) : []),
  (c, s) => goalOf(c.room, s) * CRITICAL_SHARE,
);
const healAll = (key: string, share: number, filter: (f: Living) => boolean = () => true): Step =>
  mendStep(key, "heal", (c) => c.friends.filter(filter), (_c, f) => f.hitsMax * share);
const reserve: Step = {
  key: "reserve",
  run: (_c, t) => (t.store[RESOURCE_ENERGY] < t.store.getCapacity(RESOURCE_ENERGY) * RESERVE_SHARE ? "stop" : null),
};

const hasClaim = (h: Hostile) => h.body.some((p) => p.type === "claim" && p.hits > 0);

export const DEFENSE_STEPS: Step[] = [
  attackStep("claimers", (c) => c.dangerous.filter(hasClaim)),
  criticalCore,
  attackStep("near core", (c) => {
    const core = [...c.pts, ...structures<StructureSpawn>(c.room, STRUCTURE_SPAWN).map((s) => s.pos)];
    return c.dangerous.filter((h) => near(h, core));
  }),
  attackStep("near controller", (c) => (c.room.controller ? c.dangerous.filter((h) => near(h, [c.room.controller!.pos])) : [])),
  healAll("combat<80%", 0.8, isCombat),
  attackStep("dangerous", (c) => c.dangerous),
  criticalBarriers,
  healAll("any<80%", 0.8),
  reserve,
  attackStep("harmless", (c) => c.hostiles.filter((h) => !c.dangerous.includes(h))),
  mendStep(
    "defenses to goal",
    "repair",
    (c, t) => [
      ...coreStructures(c.room),
      ...(roomBarrierTarget(c.room) > 0 ? barriers(c.room).filter((b) => b.pos.getRangeTo(t) <= FULL_REPAIR_RANGE) : []),
    ],
    (c, s) => goalOf(c.room, s),
  ),
  healAll("any to full", 1),
];

export const PEACE_STEPS: Step[] = [criticalCore, criticalBarriers, healAll("any to full", 1)];

/** Towers by room mode, safe mode as the last resort. */
export function runDefense(): void {
  for (const room of Object.values(Game.rooms)) {
    const ctrl = room.controller;
    if (!ctrl?.my) continue;

    const mine = me();
    const ally = allies();
    const enemies: Living[] = [];
    const friends: Living[] = [...room.find(FIND_MY_CREEPS), ...room.find(FIND_MY_POWER_CREEPS)];
    for (const c of [...room.find(FIND_HOSTILE_CREEPS), ...room.find(FIND_HOSTILE_POWER_CREEPS)]) {
      (relation(c.owner.username, mine, ally) === "ally" ? friends : enemies).push(c);
    }
    reportHostiles(room, enemies);
    const events = scanEvents(room);
    // An ally dropped this tick is an enemy from now on.
    if (ally.length !== allies().length) {
      for (let i = friends.length - 1; i >= 0; i--) {
        if (!friends[i].my && !allies().includes(friends[i].owner.username)) enemies.push(...friends.splice(i, 1));
      }
    }
    const defense = updateMode(room, enemies.length, events.attacked);

    const hostiles = enemies.map(toHostile);
    const dangerous = hostiles.filter((h, i) => isDangerous(h.body, enemies.length > 1, !("body" in enemies[i])));
    const towers = structures<StructureTower>(room, STRUCTURE_TOWER).filter(
      (t) => t.my && t.store[RESOURCE_ENERGY] >= TOWER_ENERGY_COST,
    );
    const ctx: Ctx = {
      room,
      towers,
      pts: towers.map((t) => ({ x: t.pos.x, y: t.pos.y })),
      enemies,
      hostiles,
      dangerous,
      friends,
      focused: events.focused,
      picks: new Map(),
      gained: new Map(),
    };
    for (const tower of towers) {
      for (const step of defense ? DEFENSE_STEPS : PEACE_STEPS) {
        const act = step.run(ctx, tower);
        if (act === null) continue;
        if (act === "stop") break;
        if (act.kind === "attack") {
          tower.attack(act.target as Creep);
        } else if (act.kind === "heal") tower.heal(act.target as Creep);
        else tower.repair(act.target as Structure);
        break;
      }
    }
    // Towers cope when they have energy and something dangerous they can out-damage (or my creeps focus).
    const focus = towers.length > 0 && dangerous.length > 0 ? pickAttack(ctx.pts, dangerous, hostiles, events.focused) : null;
    const cope = focus !== null;
    threats[room.name] = {
      time: Game.time,
      dangerous: dangerous.length,
      heal: dangerous.reduce((sum, h) => sum + healPower(h.body), 0),
      towers: towers.length,
      // Without my creeps' focus: defenders hitting a target must not count as towers coping with it.
      cope: cope && pickAttack(ctx.pts, dangerous, hostiles) !== null,
      safeMode: !!ctrl.safeMode,
      ids: dangerous.map((h) => h.id),
      focus: focus?.id,
    };
    if (dangerous.length > 0 && towers.length > 0 && !cope && Game.time % HOLD_FIRE_WARN_EVERY === 0) {
      log.warn("defense", `${room.name}: holding fire, ${dangerous.length} threats out-heal the towers`);
    }

    if (dangerous.length === 0 || ctrl.safeMode || !ctrl.safeModeAvailable || ctrl.safeModeCooldown) continue;
    const critical = coreStructures(room).filter((s) => s.hits < s.hitsMax);
    if (critical.length > 0 && !cope) {
      const result = ctrl.activateSafeMode();
      log.warn("defense", `${room.name}: safe mode activation -> ${result} (${dangerous.length} threats)`);
      safeModeTried(room.name, result, `${dangerous.length} threats, ${critical.length} damaged spawn/tower`);
    }
  }
}
