import { describe, expect, it } from "vitest";
import { pickRaidTarget, raidersWanted, raiderBody, raidRank, safeModePossible, towersHot } from "../src/raid";
import { bodyCost } from "../src/body";

describe("raiderBody", () => {
  it("ATTACK/MOVE pairs within energy, ATTACK first", () => {
    const b = raiderBody(1300);
    expect(bodyCost(b)).toBe(1300);
    expect(b.filter((p) => p === ATTACK)).toHaveLength(10);
    expect(b.slice(0, 10).every((p) => p === ATTACK)).toBe(true);
    expect(raiderBody(100)).toEqual([]);
    expect(raiderBody(100000)).toHaveLength(50);
  });
});

describe("raidersWanted", () => {
  it("fills the squad until launch", () => {
    expect(raidersWanted({ room: "a", home: "b" }, 0)).toBe(2);
    expect(raidersWanted({ room: "a", home: "b", size: 3 }, 1)).toBe(2);
    expect(raidersWanted({ room: "a", home: "b", size: 3, launched: 5 }, 1)).toBe(0);
    expect(raidersWanted({ room: "a", home: "b", done: 5 }, 0)).toBe(0);
    expect(raidersWanted({ room: "a", home: "b", notBefore: 1000 }, 0, 500)).toBe(0);
    expect(raidersWanted({ room: "a", home: "b", notBefore: 1000 }, 0, 600)).toBe(2);
  });
});

describe("safeModePossible", () => {
  const base = { level: 8, safeModeAvailable: 7, ticksToDowngrade: 104504 };
  it("follows the engine's checks", () => {
    expect(safeModePossible(base)).toBe(true);
    expect(safeModePossible({ ...base, ticksToDowngrade: 95000 })).toBe(true);
    expect(safeModePossible({ ...base, ticksToDowngrade: 94999 })).toBe(false);
    expect(safeModePossible({ ...base, safeModeAvailable: 0 })).toBe(false);
    expect(safeModePossible({ ...base, upgradeBlocked: 10 })).toBe(false);
    expect(safeModePossible({ ...base, safeModeCooldown: 10 })).toBe(false);
    expect(safeModePossible({ ...base, safeModeAvailable: 0, safeMode: 100 })).toBe(true);
  });
});

describe("towersHot", () => {
  it("needs one shot of energy", () => {
    expect(towersHot([1, 5, 9])).toBe(false);
    expect(towersHot([1, 10])).toBe(true);
    expect(towersHot([])).toBe(false);
  });
});

describe("pickRaidTarget", () => {
  it("armed creeps, then spawns, skipping covered and barriers", () => {
    const c = [
      { id: "w", kind: "constructedWall", x: 1, y: 1 },
      { id: "s1", kind: "spawn", x: 20, y: 20, covered: true },
      { id: "e", kind: "extension", x: 2, y: 2 },
      { id: "s2", kind: "spawn", x: 30, y: 30 },
      { id: "c", kind: "creep", x: 3, y: 3 },
    ];
    expect(pickRaidTarget(c, { x: 0, y: 0 })?.id).toBe("s2");
    expect(pickRaidTarget([...c, { id: "a", kind: "creep", x: 40, y: 40, dangerous: true }], { x: 0, y: 0 })?.id).toBe("a");
    expect(pickRaidTarget([c[0], c[1]], { x: 0, y: 0 })).toBeNull();
    expect(raidRank({ id: "t", kind: "storage", x: 0, y: 0 })).toBeGreaterThan(raidRank({ id: "l", kind: "lab", x: 0, y: 0 }));
  });
  it("closest within a rank", () => {
    const c = [
      { id: "far", kind: "extension", x: 40, y: 40 },
      { id: "near", kind: "extension", x: 5, y: 5 },
    ];
    expect(pickRaidTarget(c, { x: 0, y: 0 })?.id).toBe("near");
  });
});
