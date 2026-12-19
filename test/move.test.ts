import { describe, expect, it } from "vitest";
import { blocksMovement, isKeeperRoom } from "../src/core/move";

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
