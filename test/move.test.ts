import { describe, expect, it } from "vitest";
import { blocksMovement, CREEP_COST, creepTileCost, INCOMPLETE_RETRY, isKeeperRoom, retryAt } from "../src/core/move";

describe("blocksMovement", () => {
  it("roads and containers never block", () => {
    expect(blocksMovement(STRUCTURE_ROAD)).toBe(false);
    expect(blocksMovement(STRUCTURE_CONTAINER)).toBe(false);
  });

  it("own ramparts pass, others block", () => {
    expect(blocksMovement(STRUCTURE_RAMPART, true)).toBe(false);
    expect(blocksMovement(STRUCTURE_RAMPART, false)).toBe(true);
  });

  it("extensions (and their sites) block", () => {
    expect(blocksMovement(STRUCTURE_EXTENSION, true)).toBe(true);
  });
});

describe("isKeeperRoom", () => {
  it("flags sector tiles 4..6 except the center", () => {
    expect(isKeeperRoom("E6S26")).toBe(true);
    expect(isKeeperRoom("W4N4")).toBe(true);
    expect(isKeeperRoom("E5S25")).toBe(false);
    expect(isKeeperRoom("E7S28")).toBe(false);
    expect(isKeeperRoom("E6S27")).toBe(false);
  });
});

describe("creepTileCost", () => {
  it("makes a creep tile costly but passable", () => {
    expect(creepTileCost(0)).toBe(CREEP_COST);
    expect(creepTileCost(1)).toBe(CREEP_COST);
    expect(creepTileCost(0)).toBeLessThan(255);
  });

  it("keeps walls walls", () => {
    expect(creepTileCost(255)).toBe(255);
  });
});

describe("retryAt", () => {
  it("keeps a complete path until something else invalidates it", () => {
    expect(retryAt(false, 100)).toBeUndefined();
  });

  it("searches again soon after an incomplete path", () => {
    expect(retryAt(true, 100)).toBe(100 + INCOMPLETE_RETRY);
  });
});
