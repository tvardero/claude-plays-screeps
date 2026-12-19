import { shed } from "./budget";
import { buildHistory, colonyHistory, creepHistory } from "./history";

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
  /** Pixels owned by the account. */
  pixels: number;
  creeps: number;
  credits: number;
  memoryBytes: number;
  rooms: Record<string, RoomStats>;
  processes: Record<string, { cpu: number; status: string }>;
  /** Rooms and creeps skipped this tick for lack of CPU (core/budget.ts). */
  shed: { rooms: number; creeps: number };
  /** History log sizes (lines) and the current cap (src/core/history.ts). */
  history: { creep: number; build: number; colony: number; cap: number };
}

interface StatsHeap {
  processes: TickStats["processes"];
  history: TickStats[];
  lastTime: number;
  /** CPU summed per process (and "total") over the current history window. */
  window: Record<string, number>;
  windowTicks: number;
}

const heap: StatsHeap = { processes: {}, history: [], lastTime: -1, window: {}, windowTicks: 0 };

const round = (n: number) => Math.round(n * 100) / 100;

function resetIfNewTick(): void {
  if (heap.lastTime !== Game.time) {
    heap.processes = {};
    heap.lastTime = Game.time;
  }
}

export function recordProcess(name: string, cpu: number, status: string): void {
  resetIfNewTick();
  heap.processes[name] = { cpu: round(cpu), status };
  heap.window[name] = (heap.window[name] ?? 0) + cpu;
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
    const r = rooms[creep.memory.homeRoom];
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
    pixels: Game.resources?.[PIXEL] ?? 0,
    creeps: Object.keys(Game.creeps).length,
    credits: Game.market?.credits ?? 0,
    memoryBytes: RawMemory.get().length,
    rooms,
    processes: heap.processes,
    shed: shed.time === Game.time ? { rooms: shed.rooms, creeps: shed.creeps } : { rooms: 0, creeps: 0 },
    history: { creep: creepHistory.size(), build: buildHistory.size(), colony: colonyHistory.size(), cap: creepHistory.index().cap },
  };
}

export function writeStats(): void {
  const current = collectStats();
  heap.window.total = (heap.window.total ?? 0) + current.cpu.used;
  heap.windowTicks++;
  if (Game.time % HISTORY_INTERVAL === 0) {
    // History samples carry per-process CPU averaged over the window, not one tick's snapshot.
    const avg: TickStats["processes"] = {};
    // Processes that averaged 0 CPU are left out to keep the segment under its 100 KB cap.
    for (const [name, sum] of Object.entries(heap.window)) {
      const cpu = round(sum / heap.windowTicks);
      if (cpu > 0) avg[name] = { cpu, status: "avg" };
    }
    heap.window = {};
    heap.windowTicks = 0;
    heap.history.push({ ...current, processes: avg });
    if (heap.history.length > HISTORY_LENGTH) heap.history.shift();
  }
  RawMemory.segments[STATS_SEGMENT] = JSON.stringify({ current, history: heap.history });
}
