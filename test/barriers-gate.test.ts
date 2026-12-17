import { describe, expect, it } from "vitest";
import { barrierTarget } from "../src/barriers";
import { featuresForRcl } from "../src/core/features";
import { buildPriority } from "../src/construction/layout";

describe("barriers at RCL 2", () => {
  it("are gated on and built after roads with a modest target", () => {
    expect(featuresForRcl(2)).toEqual(expect.arrayContaining(["barriers", "coreRamparts", "dismantleWalls"]));
    expect(featuresForRcl(2)).not.toContain("exitRoads");
    expect(buildPriority("constructedWall")).toBeGreaterThan(buildPriority("road"));
    expect(buildPriority("rampart")).toBeGreaterThan(buildPriority("road"));
    expect(barrierTarget(2, 0)).toBe(5_000);
  });
});
