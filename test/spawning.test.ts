import { describe, expect, it } from "vitest";
import { haulersWanted, nextSpawn, type RoomCensus, type SourceInfo, workerTargets } from "../src/spawning";

const src = (over: Partial<SourceInfo> = {}): SourceInfo => ({
  id: "s1",
  slots: 3,
  distance: 10,
  container: false,
  miners: 0,
  haulers: 0,
  ...over,
});

const census = (over: Partial<RoomCensus> = {}): RoomCensus => ({
  rcl: 2,
  capacity: 300,
  available: 300,
  staticMining: true,
  sources: [src({ id: "a" }), src({ id: "b" })],
  buildRemaining: 0,
  repairNeeded: false,
  storedEnergy: 0,
  counts: { harvester: 4, upgrader: 3, builder: 0, miner: 0, hauler: 0 },
  ...over,
});

describe("workerTargets", () => {
  it("caps harvesters by source tiles and 3 per source", () => {
    expect(workerTargets(census()).harvester).toBe(6);
    expect(workerTargets(census({ sources: [src({ slots: 1 }), src({ slots: 2 })] })).harvester).toBe(3);
    expect(workerTargets(census({ sources: [src({ slots: 1 })] })).harvester).toBe(2);
  });

  it("drops harvesters for statically mined sources", () => {
    const c = census({ sources: [src({ container: true, miners: 1 }), src()] });
    expect(workerTargets(c).harvester).toBe(3);
    const all = census({ sources: [src({ container: true, miners: 1 })] });
    expect(workerTargets(all).harvester).toBe(0);
  });

  it("scales builders and upgraders", () => {
    expect(workerTargets(census({ buildRemaining: 15000 })).builder).toBe(2);
    expect(workerTargets(census({ buildRemaining: 1000 })).builder).toBe(1);
    expect(workerTargets(census({ repairNeeded: true })).builder).toBe(1);
    expect(workerTargets(census({ rcl: 1 })).upgrader).toBe(2);
    expect(workerTargets(census({ capacity: 800, storedEnergy: 300000 })).upgrader).toBe(4);
  });
});

describe("nextSpawn", () => {
  it("recovers with a harvester from available energy when the room is empty", () => {
    const req = nextSpawn(census({ available: 120, counts: { harvester: 0, upgrader: 0, builder: 0, miner: 0, hauler: 0 } }));
    expect(req?.role).toBe("harvester");
    expect(req?.emergency).toBe(true);
  });

  it("recovers with a hauler when miners are still alive", () => {
    const c = census({
      sources: [src({ id: "a", container: true, miners: 1 })],
      counts: { harvester: 0, upgrader: 1, builder: 0, miner: 1, hauler: 0 },
    });
    expect(nextSpawn(c)).toMatchObject({ role: "hauler", sourceId: "a", emergency: true });
  });

  it("spawns a miner for a source with a container, then its haulers", () => {
    const c = census({ capacity: 550, sources: [src({ id: "a", container: true })] });
    expect(nextSpawn(c)).toMatchObject({ role: "miner", sourceId: "a" });
    const withMiner = census({ capacity: 550, sources: [src({ id: "a", container: true, miners: 1 })] });
    expect(nextSpawn(withMiner)).toMatchObject({ role: "hauler", sourceId: "a" });
  });

  it("ignores static mining while the feature is off", () => {
    const c = census({ staticMining: false, sources: [src({ id: "a", container: true })] });
    expect(nextSpawn(c)?.role).not.toBe("miner");
  });

  it("sizes hauler count by distance", () => {
    expect(haulersWanted(census({ capacity: 300 }), src({ distance: 10 }))).toBe(2);
    expect(haulersWanted(census({ capacity: 550 }), src({ distance: 10 }))).toBe(1);
  });
});
