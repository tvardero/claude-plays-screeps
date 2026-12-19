import { describe, expect, it } from "vitest";
import { checkVersion, formatVersion, parseVersion, takeReplan } from "../src/construction/version";

describe("planner version", () => {
  it("parses and formats vMAJOR.MINOR", () => {
    expect(parseVersion("v1.2")).toEqual({ major: 1, minor: 2 });
    expect(parseVersion("1.2")).toBeNull();
    expect(parseVersion(undefined)).toBeNull();
    expect(formatVersion({ major: 3, minor: 0 })).toBe("v3.0");
  });

  it("same version is current", () => {
    expect(checkVersion("v1.0", { major: 1, minor: 0 }, {})).toEqual({ kind: "current" });
  });

  it("older minor upgrades, redoing the parts of every minor in between", () => {
    const redo = { 1: { 1: ["defense" as const], 2: ["roads" as const, "defense" as const], 3: ["links" as const] } };
    expect(checkVersion("v1.1", { major: 1, minor: 3 }, redo)).toEqual({ kind: "upgrade", redo: ["roads", "defense", "links"] });
    expect(checkVersion("v1.2", { major: 1, minor: 2 }, redo)).toEqual({ kind: "current" });
  });

  it("other major, newer minor or malformed is incompatible", () => {
    expect(checkVersion("v1.4", { major: 2, minor: 0 }, {})).toEqual({ kind: "incompatible" });
    expect(checkVersion("v2.0", { major: 1, minor: 4 }, {})).toEqual({ kind: "incompatible" });
    expect(checkVersion("v1.5", { major: 1, minor: 4 }, {})).toEqual({ kind: "incompatible" });
    expect(checkVersion(undefined, { major: 1, minor: 0 }, {})).toEqual({ kind: "incompatible" });
  });

  it("takeReplan removes the room from Memory.replanRooms once", () => {
    const g = globalThis as unknown as { Memory: Memory };
    g.Memory = {} as Memory;
    g.Memory.replanRooms = ["E6S27", "E7S27"];
    expect(takeReplan("E6S27")).toBe(true);
    expect(g.Memory.replanRooms).toEqual(["E7S27"]);
    expect(takeReplan("E6S27")).toBe(false);
    expect(takeReplan("E7S27")).toBe(true);
    expect(g.Memory.replanRooms).toBeUndefined();
  });
});
