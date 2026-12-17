import { describe, expect, it } from "vitest";
import { TASKS } from "../src/tasks";

const creep = (energy: number, free: number) =>
  ({ store: { energy, getFreeCapacity: () => free } }) as unknown as Creep;
const st = { id: "x", since: 1 };

describe("TASKS", () => {
  it("repair stays valid until the hits target stored in state", () => {
    const target = { hits: 500 } as unknown as Structure & { id: Id<Structure>; pos: RoomPosition };
    expect(TASKS.repair.validate(creep(50, 0), target, { ...st, until: 900 })).toBe(true);
    expect(TASKS.repair.validate(creep(50, 0), target, { ...st, until: 400 })).toBe(false);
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
