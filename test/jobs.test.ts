import { describe, expect, it } from "vitest";
import { allocate, type Demand, MIN_HOLD, reassign } from "../src/jobs";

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

describe("reassign", () => {
  const want = { deliver: 1, build: 1, repair: 0, upgrade: 1 };

  it("places pool workers (no job) into the largest deficit", () => {
    const ch = reassign([{ name: "a", since: 0 }, { name: "b", job: "upgrade", since: 0 }], want, 100);
    expect(["deliver", "build"]).toContain(ch.a);
    expect(ch.b).toBeUndefined();
  });

  it("moves surplus workers only after MIN_HOLD", () => {
    const ws = [
      { name: "a", job: "upgrade" as const, since: 90 },
      { name: "b", job: "upgrade" as const, since: 90 },
      { name: "c", job: "deliver" as const, since: 0 },
    ];
    expect(reassign(ws, want, 100)).toEqual({});
    expect(reassign(ws, want, 90 + MIN_HOLD)).toEqual({ a: "build" });
  });

  it("preempts in an emergency regardless of hold time", () => {
    const ws = [
      { name: "a", job: "build" as const, since: 99 },
      { name: "b", job: "upgrade" as const, since: 99 },
    ];
    expect(reassign(ws, { deliver: 1, build: 0, repair: 0, upgrade: 1 }, 100, ["deliver"])).toEqual({ a: "deliver" });
  });
});
