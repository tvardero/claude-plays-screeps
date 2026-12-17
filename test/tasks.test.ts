import { describe, expect, it } from "vitest";
import { TASKS } from "../src/tasks";

const creep = (energy: number, free: number) =>
  ({ store: { energy, getFreeCapacity: () => free } }) as unknown as Creep;
const st = {};

describe("TASKS", () => {
  it("repair stays valid until the hits target stored in state", () => {
    const target = { hits: 500 } as unknown as Structure & { id: Id<Structure>; pos: RoomPosition };
    expect(TASKS.repair.validate(creep(50, 0), target, { until: 900 })).toBe(true);
    expect(TASKS.repair.validate(creep(50, 0), target, { until: 400 })).toBe(false);
  });

  it("harvest is done when full, spending tasks when empty", () => {
    expect(TASKS.harvest.isDone(creep(50, 0), null, st)).toBe(true);
    expect(TASKS.build.isDone(creep(0, 50), null, st)).toBe(true);
    expect(TASKS.build.isDone(creep(10, 40), null, st)).toBe(false);
  });

  it("invalid without a target", () => {
    expect(TASKS.build.validate(creep(50, 0), null, st)).toBe(false);
  });
});

describe("gather tasks finish only when full", () => {
  it("harvest, pickup and take are not done after a partial gather", () => {
    for (const t of ["harvest", "pickup", "take"] as const) {
      expect(TASKS[t].isDone(creep(2, 48), null, st)).toBe(false);
      expect(TASKS[t].isDone(creep(50, 0), null, st)).toBe(true);
    }
  });

  it("harvest is interrupted only when the source is empty or gone", () => {
    const src = (energy: number) => ({ energy }) as unknown as Source & { pos: RoomPosition };
    expect(TASKS.harvest.validate(creep(2, 48), src(1000), st)).toBe(true);
    expect(TASKS.harvest.validate(creep(2, 48), src(0), st)).toBe(false);
    expect(TASKS.harvest.validate(creep(2, 48), null, st)).toBe(false);
  });
});
