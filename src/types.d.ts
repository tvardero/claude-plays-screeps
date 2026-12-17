interface CreepMemory {
  role: string;
  room: string;
  working?: boolean;
  sourceId?: Id<Source>;
  /**
   * Current task (src/tasks.ts): `type` picks the handler, `state` holds its arguments (target id,
   * start tick, per-type parameters). Workers commit to it until done or interrupted.
   */
  task?: { type: string; state?: { id?: string; since: number; [param: string]: unknown } };
  /** Worker job (src/jobs.ts). */
  job?: "deliver" | "build" | "repair" | "upgrade";
  /** Tick the job was assigned. */
  jobSince?: number;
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
