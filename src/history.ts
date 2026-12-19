import { buildHistory, colonyHistory, creepHistory, field } from "./core/history";
import { log } from "./core/log";

/**
 * Creep task history and construction history (lines in src/core/history.ts logs).
 *
 * Creep line: `end|creep|role|task|target|why|how|from>to|dist|start|ticks|cpu`
 * Build line: `tick|room|kind|what|why|start|done|ticks|result`
 * Colony line: `tick|room|kind|detail` (kind: ctrl, rcl, safemode, cpu; room `-` for account-wide lines)
 */

/** Per-creep tracking of the current task, in the heap (rebuilt from the task after a global reset). */
interface Track {
  type: string;
  since: number;
  from: string;
  room: string;
  x: number;
  y: number;
  dist: number;
  cpu: number;
}
const tracks: Record<string, Track> = {};

const at = (room: string, x: number, y: number) => `${room}:${x},${y}`;

function track(creep: Creep, task: CreepTask): Track {
  const { x, y, roomName } = creep.pos;
  return (tracks[creep.name] = { type: task.type, since: task.since, from: at(roomName, x, y), room: roomName, x, y, dist: 0, cpu: 0 });
}

/** "source@24,31", "extension@20,30", "drop@E6S28:3,4"; the id's tail when the target is gone. */
export function describeTarget(id: string | undefined, room: string): string {
  if (!id) return "";
  const obj = Game.getObjectById(id as Id<RoomObject & _HasId>) as (RoomObject & { structureType?: string }) | null;
  if (!obj?.pos) return `#${id.slice(-6)}`;
  let kind = obj.structureType ?? "?";
  if (!obj.structureType) {
    if ("energyCapacity" in obj && "ticksToRegeneration" in obj) kind = "source";
    else if ("resourceType" in obj && "amount" in obj) kind = "drop";
    else if ("deathTime" in obj) kind = "tomb";
    else if ("destroyTime" in obj) kind = "ruin";
    else if ("progressTotal" in obj) kind = "site";
    else if ("body" in obj) kind = "creep";
    else if ("mineralType" in obj) kind = "mineral";
  }
  const where = obj.pos.roomName === room ? `${obj.pos.x},${obj.pos.y}` : at(obj.pos.roomName, obj.pos.x, obj.pos.y);
  return `${kind}@${where}`;
}

/** Formats one creep history line. Pure; exported for tests. */
export function creepLine(
  end: number,
  name: string,
  role: string,
  task: CreepTask,
  target: string,
  how: string,
  from: string,
  to: string,
  dist: number,
  cpu: number,
): string {
  const toShort = to.includes(":") && to.split(":")[0] === from.split(":")[0] ? to.split(":")[1] : to;
  return [end, name, role, task.type, target, task.reason, how, `${from}>${toShort}`, dist, task.since, end - task.since, cpu.toFixed(2)]
    .map(field)
    .join("|");
}

/** Records the creep's current task as finished (`how`: done, replaced, or a death cause). Idle creeps log deaths only, as task `idle`. */
function finish(name: string, mem: CreepMemory, how: string, creep?: Creep): void {
  const task = mem.currentTask ?? (how === "done" || how === "replaced" ? undefined : { type: "idle", since: Game.time });
  if (!task) return;
  let t: Track | undefined = tracks[name];
  if (t && (t.since !== task.since || t.type !== task.type)) t = undefined;
  const to = creep ? at(creep.pos.roomName, creep.pos.x, creep.pos.y) : t ? at(t.room, t.x, t.y) : "?";
  const room = creep?.pos.roomName ?? t?.room ?? mem.homeRoom;
  creepHistory.push(creepLine(Game.time, name, mem.role, task, describeTarget(task.target, room), how, t?.from ?? "?", to, t?.dist ?? 0, t?.cpu ?? 0));
  delete tracks[name];
}

/** The creep's current task is about to end by its own logic. */
export function taskDone(creep: Creep): void {
  finish(creep.name, creep.memory, "done", creep);
}

/** The creep's current task (if any) is about to be replaced by `next`. */
export function taskReplaced(creep: Creep, next: CreepTask): void {
  finish(creep.name, creep.memory, "replaced", creep);
  track(creep, next);
}

/** Last look at each live creep (heap), to tell how it died. */
export interface Life {
  tick: number;
  ttl: number;
  damaged: boolean;
  /** Owners of hostile creeps in its room at the last look. */
  hostiles: string[];
  /** Where it stood: "E7S27:21,25". */
  pos: string;
}
const lives: Record<string, Life> = {};

/**
 * Death cause from the last look at the creep: `oldagedeath` (ticks to live ran out, also on the way to recycling),
 * `recycled` (on its recycle_self task, unhurt), `killed` (hurt or hostiles in its room), else `unknowndeath`
 * (no look since a global reset, suicide). Pure; exported for tests.
 */
export function deathCause(life: Life | undefined, taskType: string | undefined, now: number): string {
  if (!life) return taskType === "recycle_self" ? "recycled" : "unknowndeath";
  if (life.ttl - (now - life.tick) <= 1) return "oldagedeath";
  if (taskType === "recycle_self" && !life.damaged) return "recycled";
  if (life.damaged || life.hostiles.length > 0) return "killed";
  return "unknowndeath";
}

/** A creep died: its open task (or idleness) ends here with the death cause. */
export function creepDied(name: string, mem: CreepMemory): void {
  const life = lives[name];
  const cause = deathCause(life, mem.currentTask?.type, Game.time);
  finish(name, mem, cause);
  delete lives[name];
  if (cause === "killed") log.warn("death", deathMessage(name, mem, cause, life, Game.time));
  else if (cause === "unknowndeath") log.info("death", deathMessage(name, mem, cause, life, Game.time));
}

/** "rm1ekvhy (remote_miner, home E6S27) killed at E7S27:21,25 (seen 1 ticks ago), task remote_mine, hurt, hostiles: Invader". Pure; exported for tests. */
export function deathMessage(name: string, mem: CreepMemory, cause: string, life: Life | undefined, now: number): string {
  const where = life ? ` at ${life.pos} (seen ${now - life.tick} ticks ago)` : " (not seen since a global reset)";
  const details = [`task ${mem.currentTask?.type ?? "idle"}`];
  if (life?.damaged) details.push("hurt");
  if (life?.hostiles.length) details.push(`hostiles: ${life.hostiles.join(", ")}`);
  return `${name} (${mem.role}, home ${mem.homeRoom}) ${cause}${where}, ${details.join(", ")}`;
}

/**
 * Once per creep per tick, after its role ran: counts the tiles it moved since last tick and the CPU it used.
 * Tasks set outside setTask (spawning) are picked up here; one replaced that way is logged as replaced.
 */
export function noteCreepTick(creep: Creep, cpu: number): void {
  const { x, y, roomName } = creep.pos;
  const hostiles = creep.room.find(FIND_HOSTILE_CREEPS);
  lives[creep.name] = {
    tick: Game.time,
    ttl: creep.ticksToLive ?? CREEP_LIFE_TIME,
    damaged: creep.hits < creep.hitsMax,
    hostiles: hostiles.length ? [...new Set(hostiles.map((h) => h.owner.username))] : [],
    pos: at(roomName, x, y),
  };
  const task = creep.memory.currentTask;
  if (!task) return;
  let t: Track | undefined = tracks[creep.name];
  if (!t || t.since !== task.since || t.type !== task.type) t = track(creep, task);
  if (roomName !== t.room) t.dist++;
  else t.dist += Math.max(Math.abs(x - t.x), Math.abs(y - t.y));
  t.room = roomName;
  t.x = x;
  t.y = y;
  t.cpu += cpu;
}

// ---- construction ----

/** Formats one build history line. Pure; exported for tests. */
export function buildLine(tick: number, room: string, kind: string, what: string, why: string, start: number | string, result: string): string {
  const ticks = typeof start === "number" ? tick - start : "?";
  return [tick, room, kind, what, why, start, tick, ticks, result].map(field).join("|");
}

/** A planning step ran (`what`: layout, defense, roads, links); `cpu` it took. */
export function planned(room: string, what: string, why: string, cpu: number): void {
  buildHistory.push(buildLine(Game.time, room, "plan", what, why, Game.time, `cpu ${cpu.toFixed(1)}`));
}

/** A construction site was placed; it is resolved (built or removed) by `checkSites`. */
export function sitePlaced(room: string, type: string, x: number, y: number, why: string): void {
  const sites = ((Memory.history ??= {}).sites ??= {});
  sites[`${room}:${x},${y}:${type}`] = `${Game.time}|${field(why)}`;
}

/** Ticks between checks of open sites. */
const SITE_CHECK_EVERY = 10;

/** Resolves placed sites whose site is gone: built when the structure stands, else removed. */
export function checkSites(): void {
  if (Game.time % SITE_CHECK_EVERY !== 0) return;
  const sites = Memory.history?.sites;
  if (!sites) return;
  for (const [k, v] of Object.entries(sites)) {
    const [room, xy, type] = k.split(":");
    const [placedRaw, why] = v.split("|");
    const placed = Number(placedRaw);
    const r = Game.rooms[room];
    if (!r || placed >= Game.time) continue;
    const [x, y] = xy.split(",").map(Number);
    if (r.lookForAt(LOOK_CONSTRUCTION_SITES, x, y).some((s) => s.structureType === type)) continue;
    const built = r.lookForAt(LOOK_STRUCTURES, x, y).some((s) => s.structureType === type);
    buildHistory.push(buildLine(Game.time, room, "site", `${type}@${xy}`, why ?? "", placed, built ? "built" : "removed"));
    delete sites[k];
  }
}

// ---- colony: controller, safe mode, CPU bucket ----

/** Ticks between controller and CPU samples. */
const SAMPLE_EVERY = 100;

/** Formats one colony history line. Pure; exported for tests. */
export function colonyLine(tick: number, room: string, kind: string, detail: string): string {
  return [tick, room, kind, detail].map(field).join("|");
}

/** Controller samples: progress per tick since the last sample. Pure; exported for tests. */
export function ctrlDetail(
  level: number,
  progress: number,
  total: number,
  downgrade: number,
  prev?: { tick: number; progress: number; level: number },
  tick = 0,
): string {
  const pct = total > 0 ? ((progress / total) * 100).toFixed(1) : "max";
  const rate = prev && prev.level === level && tick > prev.tick ? ((progress - prev.progress) / (tick - prev.tick)).toFixed(1) : "?";
  return `rcl=${level} progress=${progress}/${total} pct=${pct} rate=${rate}/t downgrade=${downgrade}`;
}

interface RoomSeen {
  level: number;
  safe: boolean;
  avail: number;
  cooldown: boolean;
  sample?: { tick: number; progress: number; level: number };
}
/** Last seen controller state per room (heap; the first look after a reset is the baseline, no event). */
const seen: Record<string, RoomSeen> = {};
const cpuWindow = { sum: 0, max: 0, ticks: 0, bucket: -1, last: -Infinity };

/** End of tick (kernel): CPU used this tick, for the CPU sample. */
export function noteTickCpu(used: number): void {
  cpuWindow.sum += used;
  cpuWindow.max = Math.max(cpuWindow.max, used);
  cpuWindow.ticks++;
}

/** The bot tried to activate safe mode (src/defense.ts). */
export function safeModeTried(room: string, result: number, why: string): void {
  colonyHistory.push(colonyLine(Game.time, room, "safemode", `activate result=${result} why=${why}`));
}

/** Every tick: safe mode and level changes as events; every 100 ticks: controller and CPU samples. */
export function sampleColony(): void {
  // Due by elapsed time, not tick modulo: a tick the process is throttled only delays the sample.
  const sample = Game.time - cpuWindow.last >= SAMPLE_EVERY && (Game.time % SAMPLE_EVERY === 0 || cpuWindow.last > 0);
  for (const room of Object.values(Game.rooms)) {
    const c = room.controller;
    if (!c?.my) continue;
    const safe = !!c.safeMode;
    const cooldown = !!c.safeModeCooldown;
    const s = seen[room.name];
    if (s) {
      if (c.level !== s.level) colonyHistory.push(colonyLine(Game.time, room.name, "rcl", `${s.level}>${c.level}`));
      if (safe !== s.safe) colonyHistory.push(colonyLine(Game.time, room.name, "safemode", safe ? `on ticks=${c.safeMode}` : "off"));
      if (c.safeModeAvailable !== s.avail) colonyHistory.push(colonyLine(Game.time, room.name, "safemode", `available ${s.avail}>${c.safeModeAvailable}`));
      if (cooldown !== s.cooldown) colonyHistory.push(colonyLine(Game.time, room.name, "safemode", cooldown ? `cooldown ticks=${c.safeModeCooldown}` : "cooldown over"));
    }
    const next: RoomSeen = { level: c.level, safe, avail: c.safeModeAvailable, cooldown, sample: s?.sample };
    if (sample) {
      colonyHistory.push(colonyLine(Game.time, room.name, "ctrl", ctrlDetail(c.level, c.progress, c.progressTotal, c.ticksToDowngrade, s?.sample, Game.time)));
      next.sample = { tick: Game.time, progress: c.progress, level: c.level };
    }
    seen[room.name] = next;
  }
  if (sample) {
    const b = Game.cpu.bucket;
    const avg = cpuWindow.ticks ? (cpuWindow.sum / cpuWindow.ticks).toFixed(1) : "?";
    const delta = cpuWindow.bucket >= 0 ? `${b - cpuWindow.bucket >= 0 ? "+" : ""}${b - cpuWindow.bucket}` : "?";
    colonyHistory.push(colonyLine(Game.time, "-", "cpu", `bucket=${b}/10000 delta=${delta} avg=${avg} max=${cpuWindow.max.toFixed(1)} limit=${Game.cpu.limit}`));
    Object.assign(cpuWindow, { sum: 0, max: 0, ticks: 0, bucket: b, last: Game.time });
  }
}

/** The history process: site checks every 10 ticks, colony events and samples. */
export function runHistory(): void {
  checkSites();
  sampleColony();
}
