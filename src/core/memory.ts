import { log } from "./log";

export const MEMORY_VERSION = 1;

/** Drops memory of dead creeps and initialises versioned memory. */
export function cleanMemory(): void {
  if (Memory.version !== MEMORY_VERSION) {
    log.info("memory", `migrating ${Memory.version ?? "none"} -> ${MEMORY_VERSION}`);
    Memory.version = MEMORY_VERSION;
  }
  for (const name in Memory.creeps) {
    if (!(name in Game.creeps)) delete Memory.creeps[name];
  }
}
