import { log } from "./log";

export const MEMORY_VERSION = 9;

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
}

const LEGACY_ROLES: Record<string, string> = { harvester: "worker", upgrader: "worker", builder: "worker" };

/** Task types a migrated task may keep; anything else (idle, haul, ...) frees the creep. */
const KEPT_TASKS = new Set(["harvest", "wait", "pickup", "take", "deliver", "build", "repair", "stock", "upgrade", "mine"]);

/**
 * Brings one creep's memory to the current layout: `{ role, homeRoom, task?, recycle? }` with a flat task
 * (v8: `task.state` fields move onto the task; v9: `id` becomes `target`). Miners get their never-ending `mine` task from the old
 * `sourceId`; idle or unknown tasks are dropped (free). Pure; exported for tests.
 */
export function migrateCreep(m: LegacyCreepMemory, now: number): CreepMemory {
  const role = LEGACY_ROLES[m.role ?? ""] ?? m.role ?? "worker";
  const out: CreepMemory = { role, homeRoom: m.homeRoom ?? m.room ?? "" };
  const t = m.task as { type?: string; id?: string; target?: string; since?: number; state?: Record<string, unknown> } | undefined;
  const current = !!t && typeof t === "object" && typeof t.type === "string" && typeof t.since === "number";
  if (current && KEPT_TASKS.has(t!.type!) && (role !== "miner") === (t!.type !== "mine")) {
    const { state, id, ...rest } = t!;
    out.task = { ...(state ?? {}), ...rest } as CreepMemory["task"];
    if (id) out.task!.target = id;
    delete (out.task as Record<string, unknown>).amount;
  } else if (role === "miner" && m.sourceId) {
    out.task = { type: "mine", target: m.sourceId, since: now };
  }
  if ((m as { recycle?: boolean }).recycle) out.recycle = true;
  return out;
}

/** Drops memory of dead creeps and migrates versioned memory. */
export function cleanMemory(): void {
  if (Memory.version !== MEMORY_VERSION) {
    log.info("memory", `migrating ${Memory.version ?? "none"} -> ${MEMORY_VERSION}`);
    // v9: task.id renamed to task.target. v8: flat tasks (no task.state); idle is no task. v7 dropped room, working, sourceId, job, jobSince.
    for (const name in Memory.creeps) {
      Memory.creeps[name] = migrateCreep(Memory.creeps[name] as LegacyCreepMemory, Game.time);
    }
    Memory.version = MEMORY_VERSION;
  }
  for (const name in Memory.creeps) {
    if (!(name in Game.creeps)) delete Memory.creeps[name];
  }
}
