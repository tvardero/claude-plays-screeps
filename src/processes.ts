import { runConstruction } from "./construction";
import { trackRcl } from "./core/features";
import type { Process } from "./core/kernel";
import { cleanMemory } from "./core/memory";
import { runDefense, scanNukes } from "./defense";
import { runPools } from "./pools";
import { runLinks } from "./links";
import { runPixels } from "./pixels";
import { runCreeps } from "./roles";
import { runSpawning } from "./spawning";

export const processes: Process[] = [
  { name: "memory", priority: 0, run: cleanMemory },
  { name: "features", priority: 1, run: trackRcl },
  { name: "defense", priority: 10, run: runDefense },
  { name: "nukes", priority: 11, run: scanNukes },
  { name: "spawning", priority: 20, run: runSpawning },
  { name: "links", priority: 25, run: runLinks },
  { name: "pools", priority: 28, run: runPools },
  { name: "creeps", priority: 30, run: runCreeps },
  { name: "construction", priority: 40, run: runConstruction, minBucket: 1000 },
  { name: "pixels", priority: 90, run: runPixels },
];
