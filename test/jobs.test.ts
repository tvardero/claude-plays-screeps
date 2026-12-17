import { describe, expect, it } from "vitest";
import { allocate, type Demand, type Job, RULES, type RuleCtx } from "../src/jobs";

const d = (over: Partial<Demand> = {}): Demand => ({
  harvestSlots: 4,
  fillMissing: 0,
  haulersCover: false,
  buildRemaining: 0,
  repairHits: 0,
  controllerAtRisk: false,
  ...over,
});

const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
const jobs = (over: Partial<Record<Job, number>> = {}): Record<Job, number> => ({
  deliver: 0,
  build: 0,
  repair: 0,
  upgrade: 0,
  ...over,
});

describe("allocate", () => {
  it("harvests first (by free tiles), keeps one upgrader, splits the rest by work", () => {
    const a = allocate(9, d({ harvestSlots: 5, buildRemaining: 13000 }));
    expect(a).toEqual({ deliver: 5, build: 3, repair: 0, upgrade: 1 });
    expect(sum(a)).toBe(9);
  });

  it("a lone worker harvests unless the controller is at risk", () => {
    expect(allocate(1, d())).toEqual({ deliver: 1, build: 0, repair: 0, upgrade: 0 });
    expect(allocate(1, d({ controllerAtRisk: true })).upgrade).toBe(1);
  });

  it("with haulers covering, workers mostly build/upgrade", () => {
    const a = allocate(4, d({ haulersCover: true, buildRemaining: 30000 }));
    expect(a.upgrade).toBeGreaterThanOrEqual(1);
    expect(a.build).toBeGreaterThanOrEqual(2);
    expect(a.deliver).toBe(0);
    expect(sum(a)).toBe(4);
  });

  it("sends everyone else to upgrade when there is no other work", () => {
    expect(allocate(3, d({ haulersCover: true }))).toEqual({ deliver: 0, build: 0, repair: 0, upgrade: 3 });
  });
});

/** First rule whose condition passes (ignores task availability, which needs game objects). */
function firstRule(over: Partial<RuleCtx>): string {
  const x = {
    creep: {} as Creep,
    room: { energyAvailable: 300, energyCapacityAvailable: 300 } as Room,
    d: d(),
    have: jobs(),
    want: jobs(),
    total: 5,
    carrying: false,
    ...over,
  } as RuleCtx;
  return RULES.find((r) => r.when(x))!.name;
}

describe("RULES", () => {
  it("feeds a starving spawn first", () => {
    const room = { energyAvailable: 0, energyCapacityAvailable: 300 } as Room;
    expect(firstRule({ room, have: jobs({ upgrade: 1 }) })).toBe("nobody feeds a starving spawn");
  });

  it("keeps at least one upgrader", () => {
    expect(firstRule({ have: jobs({ deliver: 2 }), want: jobs({ deliver: 4, upgrade: 1 }) })).toBe("no creep upgrades");
    expect(firstRule({ total: 1, want: jobs({ deliver: 1 }) })).toBe("deliverers < share");
  });

  it("fills shares in order deliver, build, repair", () => {
    const want = jobs({ deliver: 2, build: 2, repair: 1, upgrade: 1 });
    expect(firstRule({ have: jobs({ upgrade: 1, deliver: 2 }), want })).toBe("builders < share");
    expect(firstRule({ have: jobs({ upgrade: 1, deliver: 2, build: 2 }), want })).toBe("repairers < share");
  });

  it("falls through to spending carried energy, then upgrading", () => {
    const have = jobs({ upgrade: 1 });
    expect(firstRule({ have, carrying: true })).toBe("carrying, spawn needs energy");
    expect(firstRule({ have })).toBe("spare energy goes to the controller");
  });
});
