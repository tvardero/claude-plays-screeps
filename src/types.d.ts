interface CreepMemory {
  role: string;
  room: string;
  working?: boolean;
  sourceId?: Id<Source>;
}

interface Memory {
  version?: number;
  logLevel?: number;
  /** Feature names (see src/core/features.ts) switched off by hand. */
  disabledFeatures?: string[];
}

interface RoomMemory {
  /** Last seen controller level, to detect level-ups. */
  rcl?: number;
}
