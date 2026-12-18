import { describe, expect, it } from "vitest";
import { bodyCost, buildBody, carryNeeded, haulerBody, minerBody, upgraderBody, workerBody } from "../src/body";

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

describe("miner and hauler bodies", () => {
  it("builds a 5-WORK miner at 550 and adds CARRY when affordable", () => {
    expect(minerBody(550)).toEqual(["work", "work", "work", "work", "work", "move"]);
    expect(minerBody(600)).toEqual(["work", "work", "work", "work", "work", "carry", "move"]);
    expect(minerBody(300)).toEqual(["work", "work", "carry", "move"]);
    expect(minerBody(100)).toEqual([]);
  });

  it("sizes haulers and carry need", () => {
    expect(haulerBody(550, 6)).toHaveLength(10);
    expect(haulerBody(550, 2)).toHaveLength(4);
    expect(carryNeeded(10)).toBe(5);
  });
});

describe("upgraderBody", () => {
  it("maxes WORK with 1 CARRY and 1 MOVE per 4 parts", () => {
    const b = upgraderBody(1300);
    expect(b.filter((p) => p === WORK).length).toBe(11);
    expect(b.filter((p) => p === CARRY).length).toBe(1);
    expect(b.filter((p) => p === MOVE).length).toBe(3);
  });
  it("caps WORK", () => {
    expect(upgraderBody(12900, 15).filter((p) => p === WORK).length).toBe(15);
  });
});
