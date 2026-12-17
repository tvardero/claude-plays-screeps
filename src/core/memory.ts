import { log } from "./log";

export const MEMORY_VERSION = 7;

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

/**
 * Brings one creep's memory to the current layout: `{ role, homeRoom, task?, recycle? }`.
 * Miners get their never-ending `mine` task from the old `sourceId`; everyone else whose task is not in
 * the current shape goes back to the free pool. Pure; exported for tests.
 */
export function migrateCreep(m: LegacyCreepMemory, now: number): CreepMemory {
  const role = LEGACY_ROLES[m.role ?? ""] ?? m.role ?? "worker";
  const out: CreepMemory = { role, homeRoom: m.homeRoom ?? m.room ?? "" };
  const t = m.task as { type?: string; id?: string; since?: number; state?: Record<string, unknown> } | undefined;
  const current = !!t && typeof t === "object" && typeof t.type === "string" && typeof t.since === "number";
  if (role === "miner") {
    if (current && t!.type === "mine") out.task = t as CreepMemory["task"];
    else if (m.sourceId) out.task = { type: "mine", id: m.sourceId, since: now };
  } else if (role === "worker" && current) {
    out.task = t as CreepMemory["task"];
  }
  // Haulers (and workers with an old-shaped task) start free; their pools reassign them.
  if ((m as { recycle?: boolean }).recycle) out.recycle = true;
  return out;
}

/** Drops memory of dead creeps and migrates versioned memory. */
export function cleanMemory(): void {
  if (Memory.version !== MEMORY_VERSION) {
    log.info("memory", `migrating ${Memory.version ?? "none"} -> ${MEMORY_VERSION}`);
    // v7: creep memory is { role, homeRoom, task?, recycle? }; room, working, sourceId, job, jobSince are gone.
    for (const name in Memory.creeps) {
      Memory.creeps[name] = migrateCreep(Memory.creeps[name] as LegacyCreepMemory, Game.time);
    }
    Memory.version = MEMORY_VERSION;
  }
  for (const name in Memory.creeps) {
    if (!(name in Game.creeps)) delete Memory.creeps[name];
  }
}
