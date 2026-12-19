import { describe, expect, it } from "vitest";
import { chooseRecycle, storageUpgradeWorkers, surplusUpgradeWorkers, upgraderNeeded, haulersWanted, isOutdated, minerLead, nextSpawn, type RoomCensus, type SourceInfo, workerTarget } from "../src/spawning";

const src = (over: Partial<SourceInfo> = {}): SourceInfo => ({
  id: "s1",
  slots: 3,
  distance: 10,
  container: false,
  miners: 0,
  stored: 0,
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
    controllerStored: 0,
    upgradeSlots: 0,
    upgraders: 0,
    upgradersSettling: 0,
    haulers: 0,
    counts: { worker: 9, miner: 0, hauler: 0, upgrader: 0, defender: 0 },
    outdated: [],
    ...over,
  };
  return { fresh: { ...c.counts }, ...c } as RoomCensus;
};

describe("workerTarget", () => {
  it("sums harvest (capped by free tiles + 1 per source), upgrade and build need", () => {
    expect(workerTarget(census())).toBe(8 + 3);
    expect(workerTarget(census({ sources: [src({ slots: 4 }), src({ slots: 1 })] }))).toBe(5 + 2 + 3);
    expect(workerTarget(census({ sources: [src({ slots: 1 })] }))).toBe(2 + 3);
  });

  it("drops harvest need for statically mined sources", () => {
    expect(workerTarget(census({ sources: [src({ container: true, miners: 1 }), src()] }))).toBe(4 + 3);
    expect(workerTarget(census({ sources: [src({ container: true, miners: 1 })] }))).toBe(3);
  });

  it("adds build, repair and stored-energy upgraders", () => {
    expect(workerTarget(census({ buildRemaining: 15000 }))).toBe(13);
    expect(workerTarget(census({ buildRemaining: 1000 }))).toBe(12);
    expect(workerTarget(census({ repairNeeded: true }))).toBe(12);
    expect(workerTarget(census({ capacity: 800, storedEnergy: 300000, sources: [] }))).toBe(2 + 5);
  });
});

describe("nextSpawn", () => {
  it("recovers with a worker from available energy when the room is empty", () => {
    const req = nextSpawn(census({ available: 120, counts: { worker: 0, miner: 0, hauler: 0, upgrader: 0, defender: 0 } }));
    expect(req).toMatchObject({ role: "worker", emergency: true });
  });

  it("recovers with a hauler when miners are still alive", () => {
    const c = census({
      sources: [src({ id: "a", container: true, miners: 1 })],
      counts: { worker: 0, miner: 1, hauler: 0, upgrader: 0, defender: 0 },
    });
    expect(nextSpawn(c)).toMatchObject({ role: "hauler", emergency: true });
  });

  it("spawns a miner for a source with a container, then its haulers", () => {
    expect(nextSpawn(census({ capacity: 550, sources: [src({ id: "a", container: true })] }))).toMatchObject({
      role: "miner",
      sourceId: "a",
    });
    const withMiner = census({ capacity: 550, sources: [src({ id: "a", container: true, miners: 1 })] });
    expect(nextSpawn(withMiner)).toMatchObject({ role: "hauler" });
  });

  it("ignores static mining while the feature is off", () => {
    const c = census({ staticMining: false, sources: [src({ id: "a", container: true })] });
    expect(nextSpawn(c)?.role).not.toBe("miner");
  });

  it("sizes hauler count by distance", () => {
    expect(haulersWanted(census({ capacity: 300 }), src({ distance: 10 }))).toBe(2);
    expect(haulersWanted(census({ capacity: 550 }), src({ distance: 10 }))).toBe(1);
  });

  it("adds a hauler for a source container backlog, at most 3", () => {
    expect(haulersWanted(census({ capacity: 800 }), src({ distance: 10, stored: 1480 }))).toBe(2);
    expect(haulersWanted(census({ capacity: 800 }), src({ distance: 10, stored: 999 }))).toBe(1);
    expect(haulersWanted(census({ capacity: 300 }), src({ distance: 30, stored: 2000 }))).toBe(3);
  });

  it("wants no hauler for a linked source unless its container backs up", () => {
    expect(haulersWanted(census({ capacity: 1800 }), src({ distance: 30, link: true }))).toBe(0);
    expect(haulersWanted(census({ capacity: 1800 }), src({ distance: 30, link: true, stored: 1500 }))).toBe(1);
  });

  it("adds an upgrader while the controller container holds a backlog", () => {
    expect(workerTarget(census({ controllerStored: 1500 }))).toBe(workerTarget(census()) + 1);
  });
});

describe("recycling", () => {
  it("marks bodies under half the affordable cost as outdated", () => {
    expect(isOutdated(200, 550)).toBe(true);
    expect(isOutdated(300, 550)).toBe(false);
  });

  const counts = { worker: 12, miner: 0, hauler: 0, upgrader: 0, defender: 0 };
  const old = [{ name: "w_old", role: "worker" as const, cost: 200 }];

  it("recycles an outdated worker once up-to-date ones meet the target", () => {
    expect(chooseRecycle(census({ counts, fresh: { ...counts, worker: 11 }, outdated: old }))).toBe("w_old");
  });

  it("keeps it while the replacement is missing", () => {
    expect(chooseRecycle(census({ counts, fresh: { ...counts, worker: 10 }, outdated: old }))).toBeNull();
  });

  it("never recycles during recovery", () => {
    const none = { worker: 0, miner: 1, hauler: 0, upgrader: 0, defender: 0 };
    const c = census({ counts: none, fresh: none, outdated: [{ name: "m", role: "miner", sourceId: "a", cost: 200 }] });
    expect(chooseRecycle(c)).toBeNull();
  });

  it("recycles an old miner once a fresh miner works its source", () => {
    const m = { worker: 9, miner: 2, hauler: 1, upgrader: 0, defender: 0 };
    const c = census({
      counts: m,
      fresh: { ...m, miner: 1 },
      sources: [src({ id: "a", container: true, miners: 1 })],
      haulers: 1,
      outdated: [{ name: "m_old", role: "miner", sourceId: "a", cost: 250 }],
    });
    expect(chooseRecycle(c)).toBe("m_old");
  });
});

describe("minerLead", () => {
  it("covers spawn time, the walk and a margin", () => {
    expect(minerLead(20, 6)).toBe(18 + 20 + 50);
  });
});

describe("dedicated upgraders", () => {
  const on = { upgradeSlots: 3, haulers: 2, rcl: 4 };
  it("need the controller container and haulers", () => {
    expect(upgraderNeeded(census({ haulers: 2 }))).toBe(false);
    expect(upgraderNeeded(census({ upgradeSlots: 3 }))).toBe(false);
    expect(upgraderNeeded(census(on))).toBe(true);
  });
  it("add one more only on a backlog once the others settled, up to the stand tiles", () => {
    expect(upgraderNeeded(census({ ...on, upgraders: 1 }))).toBe(false);
    expect(upgraderNeeded(census({ ...on, upgraders: 1, controllerStored: 1500 }))).toBe(true);
    expect(upgraderNeeded(census({ ...on, upgraders: 1, upgradersSettling: 1, controllerStored: 1500 }))).toBe(false);
    expect(upgraderNeeded(census({ ...on, upgraders: 3, controllerStored: 1500 }))).toBe(false);
    expect(upgraderNeeded(census({ ...on, rcl: 8, upgraders: 1, controllerStored: 1500 }))).toBe(false);
  });
  it("take over upgrading from workers", () => {
    expect(workerTarget(census({ ...on, sources: [src({ container: true, miners: 1 })] }))).toBe(1);
  });
  it("leave surplus to extra workers once every stand tile is taken and the container still backs up", () => {
    const mined = [src({ container: true, miners: 1, stored: 2000 }), src({ container: true, miners: 1, stored: 500 })];
    const full = { ...on, upgradeSlots: 2, upgraders: 2, controllerStored: 1900, sources: mined };
    expect(surplusUpgradeWorkers(census({ ...full, upgraders: 1 }))).toBe(0);
    expect(surplusUpgradeWorkers(census({ ...full, controllerStored: 900 }))).toBe(0);
    expect(surplusUpgradeWorkers(census({ ...full, rcl: 8, upgraders: 1 }))).toBe(0);
    expect(surplusUpgradeWorkers(census(full))).toBe(1);
    expect(surplusUpgradeWorkers(census({ ...full, sources: mined.map((s) => ({ ...s, stored: 2000 })) }))).toBe(2);
    expect(workerTarget(census(full))).toBe(2);
  });
  it("add workers that upgrade storage surplus above the reserve", () => {
    expect(storageUpgradeWorkers(0)).toBe(0);
    expect(storageUpgradeWorkers(49_999)).toBe(0);
    expect(storageUpgradeWorkers(50_000)).toBe(1);
    expect(storageUpgradeWorkers(120_000)).toBe(2);
    expect(storageUpgradeWorkers(900_000)).toBe(3);
    const mined = [src({ container: true, miners: 1 })];
    const base = { ...on, upgradeSlots: 2, upgraders: 2, sources: mined, storedEnergy: 120_000 };
    expect(surplusUpgradeWorkers(census(base))).toBe(2);
    expect(surplusUpgradeWorkers(census({ ...base, controllerStored: 1500 }))).toBe(3);
    expect(surplusUpgradeWorkers(census({ ...base, rcl: 8 }))).toBe(0);
  });
});

describe("defenders", () => {
  const threat = { dangerous: 1, heal: 0, towers: 0, cope: false, safeMode: false };
  it("spawns a defender before miners when towers cannot cope", () => {
    const req = nextSpawn(census({ capacity: 550, available: 550, threat }));
    expect(req).toMatchObject({ role: "defender", emergency: true });
    expect(req!.body).toContain("attack");
  });
  it("waits for full capacity once a defender is out", () => {
    const req = nextSpawn(census({ capacity: 800, available: 400, threat: { ...threat, dangerous: 4 }, counts: { worker: 9, miner: 0, hauler: 0, upgrader: 0, defender: 1 } }));
    expect(req).toMatchObject({ role: "defender", emergency: false });
  });
  it("spawns none while towers cope or in safe mode", () => {
    expect(nextSpawn(census({ threat: { ...threat, cope: true } }))?.role).not.toBe("defender");
    expect(nextSpawn(census({ threat: { ...threat, safeMode: true } }))?.role).not.toBe("defender");
  });
});
