import { creepDied } from "../history";
import { log } from "./log";

export const MEMORY_VERSION = 14;

/** Creep memory fields from earlier layouts, for migration only. */
interface LegacyCreepMemory {
  role?: string;
  room?: string;
  homeRoom?: string;
  working?: boolean;
  sourceId?: string;
  job?: string;
  jobSince?: number;
  _move?: unknown;
  task?: unknown;
  currentTask?: unknown;
}

const LEGACY_ROLES: Record<string, string> = { harvester: "worker", builder: "worker" };

/** Old task names (v10 renames). */
const RENAMED: Record<string, string> = { mine: "infinite_mine", upgrade: "upgrade_controller", recycle: "recycle_self", wait: "harvest", stock: "deliver" };

/** Task types a migrated task may keep; anything else (idle, haul, ...) frees the creep. */
const KEPT_TASKS = new Set([
  "harvest",
  "pickup",
  "take",
  "deliver",
  "build",
  "repair",
  "emergency_deliver",
  "stockpile",
  "upgrade_controller",
  "infinite_mine",
  "infinite_upgrade",
  "recycle_self",
]);

/**
 * Brings one creep's memory to the current layout: `{ role, homeRoom, currentTask? }` with a flat task
 * (v8: `task.state` fields move onto the task; v9: `id` becomes `target`; v10: `mine`, `upgrade` become
 * `infinite_mine`, `upgrade_controller`, the `recycle` flag becomes a `recycle_self` task, wait drops
 * `range`; v11: `wait` becomes `harvest`; v12: `stock` becomes `deliver`; v13: `task` becomes `currentTask`, `nextTask` starts empty). Miners get `infinite_mine` from the old `sourceId`; idle or unknown tasks are dropped (free).
 * Pure; exported for tests.
 */
export function migrateCreep(m: LegacyCreepMemory, now: number): CreepMemory {
  const role = LEGACY_ROLES[m.role ?? ""] ?? m.role ?? "worker";
  const out: CreepMemory = { role, homeRoom: m.homeRoom ?? m.room ?? "" };
  const t = (m.currentTask ?? m.task) as { type?: string; id?: string; target?: string; since?: number; state?: Record<string, unknown> } | undefined;
  const current = !!t && typeof t === "object" && typeof t.type === "string" && typeof t.since === "number";
  const type = current ? (RENAMED[t!.type!] ?? t!.type!) : "";
  if ((m as { recycle?: boolean }).recycle || type === "recycle_self") {
    out.currentTask = { type: "recycle_self", since: now };
  } else if (current && KEPT_TASKS.has(type) && (role !== "miner") === (type !== "infinite_mine")) {
    const { state, id, ...rest } = t!;
    const task = { ...(state ?? {}), ...rest, type } as Record<string, unknown>;
    if (id) task.target = id;
    delete task.amount;
    delete task.range;
    if (t!.type === "wait") {
      delete task.x;
      delete task.y;
    }
    out.currentTask = task as unknown as CreepTask;
  } else if (role === "miner" && m.sourceId) {
    out.currentTask = { type: "infinite_mine", target: m.sourceId, since: now };
  }
  return out;
}

/** Drops memory of dead creeps and migrates versioned memory. */
export function cleanMemory(): void {
  if (Memory.version !== MEMORY_VERSION) {
    log.info("memory", `migrating ${Memory.version ?? "none"} -> ${MEMORY_VERSION}`);
    // v14: Memory.remotes unsafeUntil means a player holds the room only; attackers are now `danger` (seen again on sight).
    for (const r of Object.values(Memory.remotes ?? {})) delete r.unsafeUntil;
    // v13: task -> currentTask. v12: stock -> deliver. v11: wait task removed (-> harvest). v10: task renames, recycle flag -> recycle_self task. v9: task.id renamed to task.target. v8: flat tasks (no task.state); idle is no task. v7 dropped room, working, sourceId, job, jobSince.
    for (const name in Memory.creeps) {
      Memory.creeps[name] = migrateCreep(Memory.creeps[name] as LegacyCreepMemory, Game.time);
    }
    Memory.version = MEMORY_VERSION;
  }
  for (const name in Memory.creeps) {
    if (name in Game.creeps) continue;
    creepDied(name, Memory.creeps[name]);
    delete Memory.creeps[name];
  }
}
