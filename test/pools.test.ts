import { describe, expect, it } from "vitest";
import { allocate, type Demand, type PoolCtx, WORKER_CONDITIONS } from "../src/pools";
import type { TaskType } from "../src/tasks";

const d = (over: Partial<Demand> = {}): Demand => ({ harvestSlots: 4, haulersCover: false, buildRemaining: 0, repairHits: 0, ...over });
const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);

describe("allocate", () => {
  it("harvest tiles first, one upgrader, the rest by work", () => {
    const a = allocate(9, d({ harvestSlots: 5, buildRemaining: 13000 }));
    expect(a).toEqual({ harvest: 5, build: 3, repair: 0, upgrade: 1 });
    expect(sum(a)).toBe(9);
  });

  it("everyone else upgrades with no other work", () => {
    expect(allocate(3, d({ haulersCover: true }))).toEqual({ harvest: 0, build: 0, repair: 0, upgrade: 3 });
  });
});

/** Names of conditions whose `when` passes, in order (targets need game objects). */
function passing(energy: number, cap: number, over: Partial<PoolCtx> = {}, held: Partial<Record<TaskType, number>> = {}): string[] {
  const x = {
    room: {} as Room,
    creep: {} as Creep,
    empty: energy === 0,
    carrying: energy > 0,
    low: energy < cap / 2,
    starving: false,
    d: d(),
    holding: (t: TaskType) => held[t] ?? 0,
    want: { harvest: 4, build: 1, repair: 0, upgrade: 1 },
    ...over,
  } as PoolCtx;
  return WORKER_CONDITIONS.filter((c) => c.when(x)).map((c) => c.name);
}

describe("WORKER_CONDITIONS", () => {
  it("an empty creep only gathers", () => {
    expect(passing(0, 100, {}, { upgrade_controller: 2 })).toEqual([
      "dropped energy",
      "tombstone or ruin with energy",
      "free tile at a source (+1)",
      "energy in storage or containers",
    ]);
  });

  it("a carrying creep with nobody upgrading reaches the normal upgrade rule after spawn and towers", () => {
    const names = passing(100, 100);
    expect(names.indexOf("fewer than 2 upgraders")).toBe(names.indexOf("spawn or towers need energy") + 1);
  });

  it("a starving spawn comes first", () => {
    expect(passing(10, 100, { starving: true })[0]).toBe("spawn starving, nobody delivers");
  });

  it("a full creep spends: critical repair, spawn and towers, second upgrader, extensions, build share", () => {
    const names = passing(100, 100, {}, { upgrade_controller: 1 });
    expect(names.slice(0, 5)).toEqual([
      "damaged tower or spawn",
      "spawn or towers need energy",
      "fewer than 2 upgraders",
      "extensions need energy",
      "builders below share",
    ]);
  });

  it("a low creep tops up before spending, and spends when nothing is left to gather", () => {
    const names = passing(20, 100, {}, { upgrade_controller: 2 });
    expect(names.indexOf("free tile at a source (+1)")).toBeLessThan(names.indexOf("spawn or towers need energy"));
    expect(names).toContain("upgrade");
  });

  it("with haulers covering, workers deliver only when the spawn starves", () => {
    expect(passing(100, 100, { d: d({ haulersCover: true }) }, { upgrade_controller: 2 })).not.toContain("extensions need energy");
  });
});
