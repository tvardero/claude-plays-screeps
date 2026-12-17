import { describe, expect, it } from "vitest";
import { bodyCost, buildBody, workerBody } from "../src/body";

describe("buildBody", () => {
  it("repeats the pattern within the energy budget", () => {
    const body = buildBody([WORK, CARRY, MOVE], 550);
    expect(body).toHaveLength(6);
    expect(bodyCost(body)).toBe(400);
  });
  it("returns empty when unaffordable", () => {
    expect(buildBody([WORK, CARRY, MOVE], 150)).toEqual([]);
  });
  it("respects maxRepeats and the 50 part cap", () => {
    expect(buildBody([WORK, CARRY, MOVE], 10000, 3)).toHaveLength(9);
    expect(buildBody([MOVE], 100000, 100)).toHaveLength(50);
  });
});

describe("workerBody", () => {
  it("scales with energy and spends leftovers on CARRY+MOVE", () => {
    expect(workerBody(300)).toEqual(["work", "carry", "move", "carry", "move"]);
    expect(workerBody(550)).toHaveLength(8);
    expect(workerBody(200)).toEqual(["work", "carry", "move"]);
    expect(workerBody(100)).toEqual([]);
    expect(workerBody(5000)).toHaveLength(15);
  });
});
