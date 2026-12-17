/** A task (src/tasks.ts), flat: `type` picks the logic, `target` the target's id (fixed at assignment), `since` the
 * start tick, other fields are type-specific. */
interface CreepTask {
  type: string;
  target?: string;
  since: number;
  /** Why it was given: the pool condition name, or "spawn", "outdated", "hauler pickup", "no source". */
  reason?: string;
  /** repair: stop at this many hits. */
  until?: number;
  /** harvest: the reserved tile next to the source (none for the +1 overflow creep). */
  x?: number;
  y?: number;
}

/** Creep memory is only role, home room and tasks; the tasks drive behavior. */
interface CreepMemory {
  role: string;
  homeRoom: string;
  /** What the creep does now. None: the creep is free and its pool (src/pools.ts) assigns one. */
  currentTask?: CreepTask;
  /** Workers and haulers: the task predicted to follow; revalidated and promoted when currentTask ends. */
  nextTask?: CreepTask;
}

interface Memory {
  version?: number;
  logLevel?: number;
  /** Feature names (see src/core/features.ts) switched off by hand. */
  disabledFeatures?: string[];
  /** Draw creep paths with RoomVisual (costs CPU). */
  visualizePaths?: boolean;
  /** Stop generating pixels from a full CPU bucket. */
  disablePixels?: boolean;
  /** Show the task bubble every tick, not only when the task changes. */
  sayEveryTick?: boolean;
  /** Show task bubbles to other players too. */
  publicSay?: boolean;
}

interface RoomMemory {
  /** Last seen controller level, to detect level-ups. */
  rcl?: number;
  /** Incoming nukes: "x,y,landingTick,launchRoom". Cleared when none are left. */
  nukes?: string[];
}
