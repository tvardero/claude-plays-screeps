import { buildHistory, creepHistory, field } from "./core/history";

/**
 * Creep task history and construction history (lines in src/core/history.ts logs).
 *
 * Creep line: `end|creep|role|task|target|why|how|from>to|dist|start|ticks|cpu`
 * Build line: `tick|room|kind|what|why|start|done|ticks|result`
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
  const toShort = to.split(":")[0] === from.split(":")[0] ? to.split(":")[1] : to;
  return [end, name, role, task.type, target, task.reason, how, `${from}>${toShort}`, dist, task.since, end - task.since, cpu.toFixed(2)]
    .map(field)
    .join("|");
}

/** Records the creep's current task as finished (`how`: done, replaced, died). */
function finish(name: string, mem: CreepMemory, how: string, creep?: Creep): void {
  const task = mem.currentTask;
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

/** A creep died: its open task ends here. */
export function creepDied(name: string, mem: CreepMemory): void {
  finish(name, mem, "died");
}

/**
 * Once per creep per tick, after its role ran: counts the tiles it moved since last tick and the CPU it used.
 * Tasks set outside setTask (spawning) are picked up here; one replaced that way is logged as replaced.
 */
export function noteCreepTick(creep: Creep, cpu: number): void {
  const task = creep.memory.currentTask;
  if (!task) return;
  let t: Track | undefined = tracks[creep.name];
  if (!t || t.since !== task.since || t.type !== task.type) t = track(creep, task);
  const { x, y, roomName } = creep.pos;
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
