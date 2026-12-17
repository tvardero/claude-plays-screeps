import { describe, expect, it } from "vitest";
import { blocksMovement } from "../src/core/move";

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
