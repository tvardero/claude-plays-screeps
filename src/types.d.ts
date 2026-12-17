/** Creep memory is only role, home room, current task and the recycle flag; the task drives behavior. */
interface CreepMemory {
  role: string;
  homeRoom: string;
  /**
   * Current task (src/tasks.ts), flat: `type` picks the logic, `target` the target's id (fixed at assignment), `since` the start tick,
   * other fields are type-specific. None: the creep is free and its pool (src/pools.ts) assigns one.
   */
  task?: {
    type: string;
    target?: string;
    since: number;
    /** wait: distance kept from the busy source. */
    range?: number;
    /** repair: stop at this many hits. */
    until?: number;
  };
  /** Marked outdated: walk to the spawn and get recycled. */
  recycle?: boolean;
}

interface Memory {
  version?: number;
  logLevel?: number;
  /** Feature names (see src/core/features.ts) switched off by hand. */
  disabledFeatures?: string[];
  /** Draw creep paths with RoomVisual (costs CPU). */
  visualizePaths?: boolean;
  /** Show task bubbles to other players too. */
  publicSay?: boolean;
}

interface RoomMemory {
  /** Last seen controller level, to detect level-ups. */
  rcl?: number;
  /** Incoming nukes: "x,y,landingTick,launchRoom". Cleared when none are left. */
  nukes?: string[];
}
