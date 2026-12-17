interface CreepMemory {
  role: string;
  room: string;
  working?: boolean;
  sourceId?: Id<Source>;
  /** Current task label, for speech bubbles on change. */
  task?: string;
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
}
