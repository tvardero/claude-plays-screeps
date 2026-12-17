import { describe, expect, it } from "vitest";
import { populationTargets } from "../src/spawning";

const base = { sourceSlots: [3, 3], buildRemaining: 0, rcl: 2, workPerCreep: 1 };

describe("populationTargets", () => {
  it("caps harvesters by source tiles and 3 per source", () => {
    expect(populationTargets(base).harvester).toBe(6);
    expect(populationTargets({ ...base, sourceSlots: [1, 2] }).harvester).toBe(3);
    expect(populationTargets({ ...base, sourceSlots: [1] }).harvester).toBe(2);
  });

  it("needs fewer, bigger creeps as WORK per creep grows", () => {
    expect(populationTargets({ ...base, workPerCreep: 4 })).toEqual({ harvester: 4, upgrader: 2, builder: 0 });
  });

  it("adds builders only while there is something to build", () => {
    expect(populationTargets({ ...base, buildRemaining: 15000 }).builder).toBe(2);
    expect(populationTargets({ ...base, buildRemaining: 1000 }).builder).toBe(1);
    expect(populationTargets({ ...base, rcl: 1 }).upgrader).toBe(2);
  });
});
