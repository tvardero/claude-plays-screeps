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

/** Names of rules whose condition passes, in order (task availability needs game objects). */
function passing(over: Partial<RuleCtx>): string[] {
  const x = {
    room: {} as Room,
    d: d(),
    have: jobs(),
    want: jobs(),
    total: 5,
    carrying: false,
    full: false,
    starving: false,
    ...over,
  } as RuleCtx;
  return RULES.filter((r) => r.when(x)).map((r) => r.name);
}

describe("RULES", () => {
  it("feeds a starving spawn first, even with a partial load", () => {
    expect(passing({ carrying: true, starving: true, have: jobs({ upgrade: 1 }) })[0]).toBe("spawn starving, nobody delivers");
  });

  it("keeps at least one upgrader", () => {
    expect(passing({ carrying: true, full: true, have: jobs({ deliver: 2 }) })[0]).toBe("no creep upgrades");
    expect(passing({ carrying: true, full: true, total: 1 })[0]).toBe("spawn or extensions need energy");
  });

  it("full workers spend: deliver, then shares for build and repair", () => {
    const want = jobs({ deliver: 2, build: 2, repair: 1, upgrade: 1 });
    const names = passing({ carrying: true, full: true, have: jobs({ upgrade: 1, deliver: 2 }), want });
    expect(names.slice(0, 3)).toEqual(["spawn or extensions need energy", "builders below share", "repairers below share"]);
  });

  it("a partly full worker tops up before spending (no emergency)", () => {
    const names = passing({ carrying: true, full: false, have: jobs({ upgrade: 1 }), want: jobs({ deliver: 4, upgrade: 1 }) });
    expect(names[0]).toBe("harvesters below share");
    expect(names).not.toContain("spawn or extensions need energy");
    expect(names.indexOf("gather")).toBeLessThan(names.indexOf("nothing to gather, deliver"));
  });

  it("empty workers only gather", () => {
    const names = passing({ have: jobs({ upgrade: 1 }) });
    expect(names).toEqual(["gather"]);
  });
});
