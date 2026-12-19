// Minimal Screeps globals for unit tests.
const g = globalThis as Record<string, unknown>;
Object.assign(g, {
  WORK: "work",
  CARRY: "carry",
  MOVE: "move",
  ATTACK: "attack",
  RANGED_ATTACK: "ranged_attack",
  HEAL: "heal",
  CLAIM: "claim",
  TOUGH: "tough",
  RESOURCE_ENERGY: "energy",
  FIND_HOSTILE_CREEPS: 103,
  STRUCTURE_ROAD: "road",
  STRUCTURE_CONTAINER: "container",
  STRUCTURE_RAMPART: "rampart",
  STRUCTURE_EXTENSION: "extension",
  STRUCTURE_TOWER: "tower",
  CREEP_LIFE_TIME: 1500,
  STRUCTURE_SPAWN: "spawn",
  MAX_CREEP_SIZE: 50,
  CARRY_CAPACITY: 50,
  SPAWN_ENERGY_CAPACITY: 300,
  TOWER_ENERGY_COST: 10,
  CONTROLLER_DOWNGRADE_SAFEMODE_THRESHOLD: 5000,
  CONTROLLER_DOWNGRADE: { 1: 20000, 2: 10000, 3: 20000, 4: 40000, 5: 80000, 6: 120000, 7: 150000, 8: 200000 },
  BODYPART_COST: { move: 50, work: 100, carry: 50, attack: 80, ranged_attack: 150, heal: 250, claim: 600, tough: 10 },
});

export function mockGame(overrides: Record<string, unknown> = {}): void {
  let cpu = 0;
  g.Game = {
    time: 100,
    cpu: { limit: 20, tickLimit: 500, bucket: 10000, getUsed: () => (cpu += 0.5) },
    gcl: { level: 1, progress: 0, progressTotal: 1000 },
    gpl: { level: 0 },
    market: { credits: 0 },
    rooms: {},
    creeps: {},
    ...overrides,
  };
  g.Memory = { creeps: {} };
  g.RawMemory = { segments: {} as Record<number, string>, get: () => "{}", setActiveSegments: () => undefined };
  g.console = console;
}
