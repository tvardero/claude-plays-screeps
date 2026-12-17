import { log } from "./log";

export const MEMORY_VERSION = 5;

/** Drops memory of dead creeps and initialises versioned memory. */
export function cleanMemory(): void {
  if (Memory.version !== MEMORY_VERSION) {
    log.info("memory", `migrating ${Memory.version ?? "none"} -> ${MEMORY_VERSION}`);
    // v2: paths moved from creep memory (moveTo's _move) to the heap.
    for (const name in Memory.creeps) delete (Memory.creeps[name] as { _move?: unknown })._move;
    // v3: harvester/upgrader/builder became one "worker" role with a job.
    const jobs: Record<string, CreepMemory["job"]> = { harvester: "deliver", upgrader: "upgrade", builder: "build" };
    for (const name in Memory.creeps) {
      const m = Memory.creeps[name];
      if (m.role in jobs) {
        m.job = jobs[m.role];
        m.jobSince = Game.time;
        m.role = "worker";
      }
    }
    // v4: task is an object ({ t, id, s }); string tasks are dropped, workers start in the free pool.
    for (const name in Memory.creeps) {
      const m = Memory.creeps[name] as CreepMemory & { task?: unknown };
      if (typeof m.task === "string") {
        delete m.task;
        delete m.job;
      }
    }
    // v5: task shape { t, id, s } -> { type, state }. Old tasks are dropped; workers go back to the pool.
    for (const name in Memory.creeps) {
      const m = Memory.creeps[name];
      const t = m.task as { t?: string } | undefined;
      if (t && t.t !== undefined) {
        delete m.task;
        delete m.job;
      }
    }
    Memory.version = MEMORY_VERSION;
  }
  for (const name in Memory.creeps) {
    if (!(name in Game.creeps)) delete Memory.creeps[name];
  }
}
