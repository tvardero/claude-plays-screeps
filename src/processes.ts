import { runConstruction } from "./construction";
import { trackRcl } from "./core/features";
import type { Process } from "./core/kernel";
import { cleanMemory } from "./core/memory";
import { clearStrayWalls, runDefense, scanNukes } from "./defense";
import { runPools } from "./pools";
import { runLinks } from "./links";
import { runMarket } from "./market";
import { runPixels } from "./pixels";
import { runRemotes } from "./remote";
import { runCreeps } from "./roles";
import { runHistory } from "./history";
import { runSpawning } from "./spawning";

export const processes: Process[] = [
  { name: "memory", priority: 0, run: cleanMemory, critical: true },
  { name: "features", priority: 1, run: trackRcl, critical: true },
  { name: "defense", priority: 10, run: runDefense, critical: true },
  { name: "nukes", priority: 11, run: scanNukes, critical: true },
  { name: "strayWalls", priority: 45, run: clearStrayWalls },
  { name: "remote", priority: 15, run: runRemotes },
  { name: "spawning", priority: 20, run: runSpawning, critical: true },
  { name: "links", priority: 25, run: runLinks, critical: true },
  { name: "pools", priority: 28, run: runPools, critical: true },
  { name: "creeps", priority: 30, run: runCreeps, critical: true },
  { name: "construction", priority: 40, run: runConstruction, minBucket: 1000 },
  { name: "market", priority: 85, run: runMarket, minBucket: 1000 },
  { name: "pixels", priority: 90, run: runPixels },
  { name: "history", priority: 95, run: runHistory },
];
