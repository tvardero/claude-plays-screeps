import { describe, expect, it } from "vitest";
import { pickRampart, preferMass } from "../src/combat";
import { defenderBody, bodyCost } from "../src/body";

describe("pickRampart", () => {
  it("takes the rampart closest to the target, ties to the creep", () => {
    const spots = [{ x: 10, y: 10 }, { x: 12, y: 10 }, { x: 12, y: 14 }];
    expect(pickRampart(spots, { x: 13, y: 12 }, { x: 12, y: 15 })).toEqual({ x: 12, y: 14 });
    expect(pickRampart(spots, { x: 13, y: 11 }, { x: 0, y: 0 })).toEqual({ x: 12, y: 10 });
  });
  it("chases when no rampart is within reach", () => {
    expect(pickRampart([{ x: 10, y: 10 }], { x: 30, y: 30 }, { x: 10, y: 10 })).toBeNull();
    expect(pickRampart([], { x: 30, y: 30 }, { x: 10, y: 10 })).toBeNull();
  });
});

describe("preferMass", () => {
  it("mass attacks only when it beats one ranged attack", () => {
    expect(preferMass([3])).toBe(false);
    expect(preferMass([1])).toBe(false);
    expect(preferMass([1, 3])).toBe(true);
    expect(preferMass([2, 2, 2])).toBe(true);
  });
});

describe("defenderBody", () => {
  it("fits the energy, combat parts first, one MOVE per part", () => {
    for (const e of [130, 300, 550, 800, 1300, 12900]) {
      const b = defenderBody(e);
      expect(bodyCost(b)).toBeLessThanOrEqual(e);
      expect(b.length).toBeLessThanOrEqual(50);
      const moves = b.filter((p) => p === "move").length;
      expect(moves * 2).toBe(b.length);
      expect(b.indexOf("move")).toBe(b.length - moves);
    }
    expect(defenderBody(600)).toEqual(["attack", "attack", "ranged_attack", "attack", "move", "move", "move", "move"]);
  });
});
