import type { Process } from "./core/kernel";
import { cleanMemory } from "./core/memory";
import { runDefense } from "./defense";
import { runCreeps } from "./roles";
import { runSpawning } from "./spawning";

export const processes: Process[] = [
  { name: "memory", priority: 0, run: cleanMemory },
  { name: "defense", priority: 10, run: runDefense },
  { name: "spawning", priority: 20, run: runSpawning },
  { name: "creeps", priority: 30, run: runCreeps },
];
