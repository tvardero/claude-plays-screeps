interface CreepMemory {
  role: string;
  room: string;
  working?: boolean;
  sourceId?: Id<Source>;
}

interface Memory {
  version?: number;
  logLevel?: number;
}
