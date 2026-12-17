import { describe, expect, it } from "vitest";
import { chooseRecycle, haulersWanted, isOutdated, nextSpawn, type RoomCensus, type SourceInfo, workerTargets } from "../src/spawning";

const src = (over: Partial<SourceInfo> = {}): SourceInfo => ({
  id: "s1",
  slots: 3,
  distance: 10,
  container: false,
  miners: 0,
  haulers: 0,
  ...over,
});

const census = (over: Partial<RoomCensus> = {}): RoomCensus => {
  const c = {
  rcl: 2,
  capacity: 300,
  available: 300,
  staticMining: true,
  sources: [src({ id: "a" }), src({ id: "b" })],
  buildRemaining: 0,
  repairNeeded: false,
  storedEnergy: 0,
  counts: { harvester: 4, upgrader: 3, builder: 0, miner: 0, hauler: 0 },
  outdated: [],
  ...over,
  };
  return { fresh: { ...c.counts }, ...c } as RoomCensus;
};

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

describe("recycling", () => {
  it("marks bodies under half the affordable cost as outdated", () => {
    expect(isOutdated(200, 550)).toBe(true);
    expect(isOutdated(300, 550)).toBe(false);
  });

  const counts = { harvester: 7, upgrader: 3, builder: 0, miner: 0, hauler: 0 };
  const old = [{ name: "h_old", role: "harvester" as const, cost: 200 }];

  it("recycles an outdated creep once up-to-date ones meet the target", () => {
    const c = census({ counts, fresh: { ...counts, harvester: 6 }, outdated: old });
    expect(chooseRecycle(c)).toBe("h_old");
  });

  it("keeps it while the replacement is missing", () => {
    const c = census({ counts, fresh: { ...counts, harvester: 5 }, outdated: old });
    expect(chooseRecycle(c)).toBeNull();
  });

  it("never recycles during recovery", () => {
    const none = { harvester: 0, upgrader: 3, builder: 0, miner: 0, hauler: 0 };
    const c = census({ counts: none, fresh: none, outdated: [{ name: "u_old", role: "upgrader", cost: 200 }] });
    expect(chooseRecycle(c)).toBeNull();
  });

  it("recycles an old miner once a fresh miner works its source", () => {
    const m = { harvester: 2, upgrader: 3, builder: 0, miner: 2, hauler: 1 };
    const c = census({
      counts: m,
      fresh: { ...m, miner: 1 },
      sources: [src({ id: "a", container: true, miners: 1, haulers: 1 })],
      outdated: [{ name: "m_old", role: "miner", sourceId: "a", cost: 250 }],
    });
    expect(chooseRecycle(c)).toBe("m_old");
  });
});
