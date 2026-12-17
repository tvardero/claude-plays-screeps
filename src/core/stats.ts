/**
 * Per-tick stats, written as JSON to a raw memory segment so they can be read
 * through screeps-mcp (memory segment tools) without bloating Memory.
 */
export const STATS_SEGMENT = 90;
const HISTORY_INTERVAL = 10;
const HISTORY_LENGTH = 100;

export interface RoomStats {
  rcl: number;
  progress: number;
  progressTotal: number;
  energyAvailable: number;
  energyCapacity: number;
  storedEnergy: number;
  creeps: number;
  /** Incoming nukes, "x,y,landingTick,launchRoom". */
  nukes: string[];
}

export interface TickStats {
  time: number;
  cpu: { used: number; limit: number; bucket: number };
  gcl: { level: number; progress: number; progressTotal: number };
  gpl: number;
  creeps: number;
  credits: number;
  memoryBytes: number;
  rooms: Record<string, RoomStats>;
  processes: Record<string, { cpu: number; status: string }>;
}

interface StatsHeap {
  processes: TickStats["processes"];
  history: TickStats[];
  lastTime: number;
}

const heap: StatsHeap = { processes: {}, history: [], lastTime: -1 };

function resetIfNewTick(): void {
  if (heap.lastTime !== Game.time) {
    heap.processes = {};
    heap.lastTime = Game.time;
  }
}

export function recordProcess(name: string, cpu: number, status: string): void {
  resetIfNewTick();
  heap.processes[name] = { cpu: Math.round(cpu * 100) / 100, status };
}

export function collectStats(): TickStats {
  resetIfNewTick();
  const rooms: Record<string, RoomStats> = {};
  for (const room of Object.values(Game.rooms)) {
    const ctrl = room.controller;
    if (!ctrl?.my) continue;
    rooms[room.name] = {
      rcl: ctrl.level,
      progress: ctrl.progress,
      progressTotal: ctrl.progressTotal,
      energyAvailable: room.energyAvailable,
      energyCapacity: room.energyCapacityAvailable,
      storedEnergy: room.storage?.store[RESOURCE_ENERGY] ?? 0,
      creeps: 0,
      nukes: Memory.rooms?.[room.name]?.nukes ?? [],
    };
  }
  for (const creep of Object.values(Game.creeps)) {
    const r = rooms[creep.memory.room];
    if (r) r.creeps++;
  }
  return {
    time: Game.time,
    cpu: {
      used: Math.round(Game.cpu.getUsed() * 100) / 100,
      limit: Game.cpu.limit,
      bucket: Game.cpu.bucket,
    },
    gcl: { level: Game.gcl.level, progress: Game.gcl.progress, progressTotal: Game.gcl.progressTotal },
    gpl: Game.gpl?.level ?? 0,
    creeps: Object.keys(Game.creeps).length,
    credits: Game.market?.credits ?? 0,
    memoryBytes: RawMemory.get().length,
    rooms,
    processes: heap.processes,
  };
}

export function writeStats(): void {
  const current = collectStats();
  if (Game.time % HISTORY_INTERVAL === 0) {
    heap.history.push({ ...current, processes: {} });
    if (heap.history.length > HISTORY_LENGTH) heap.history.shift();
  }
  RawMemory.segments[STATS_SEGMENT] = JSON.stringify({ current, history: heap.history });
}
