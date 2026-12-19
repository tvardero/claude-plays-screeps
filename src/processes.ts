import { runConstruction } from "./construction";
import { trackRcl } from "./core/features";
import type { Process } from "./core/kernel";
import { cleanMemory } from "./core/memory";
import { runDefense, scanNukes } from "./defense";
import { runPools } from "./pools";
import { runLinks } from "./links";
import { runMarket } from "./market";
import { runPixels } from "./pixels";
import { runRemotes } from "./remote";
import { CREEP_GROUPS, runCreepGroup } from "./roles";
import { runHistory } from "./history";
import { runSpawning } from "./spawning";

export const processes: Process[] = [
  { name: "memory", priority: 0, run: cleanMemory, critical: true },
  { name: "features", priority: 1, run: trackRcl, critical: true },
  { name: "defense", priority: 10, run: runDefense, critical: true },
  { name: "nukeDetection", priority: 11, run: scanNukes, critical: true },
  { name: "remoteRooms", priority: 15, run: runRemotes },
  { name: "spawning", priority: 20, run: runSpawning, critical: true },
  { name: "links", priority: 25, run: runLinks, critical: true },
  { name: "pools", priority: 28, run: runPools, critical: true },
  ...CREEP_GROUPS.map(
    (g, i): Process => ({ name: `creeps.${g.name}`, priority: 30 + i, run: () => runCreepGroup(g.name, g.critical), critical: g.critical }),
  ),
  { name: "construction", priority: 40, run: runConstruction, minBucket: 1000 },
  { name: "market", priority: 85, run: runMarket, minBucket: 1000 },
  { name: "pixels", priority: 90, run: runPixels },
  { name: "history", priority: 95, run: runHistory },
];
