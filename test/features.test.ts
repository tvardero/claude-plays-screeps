import { describe, expect, it } from "vitest";
import { featuresForRcl } from "../src/core/features";

describe("featuresForRcl", () => {
  it("enables features as RCL rises", () => {
    expect(featuresForRcl(1)).toEqual([]);
    expect(featuresForRcl(2)).toEqual(["extensions", "sourceContainers", "controllerContainer", "roads", "staticMining", "barriers", "exitRoads", "dismantleWalls", "coreRamparts"]);
    expect(featuresForRcl(3)).toContain("towers");
    expect(featuresForRcl(3)).toContain("roads");
  });

  it("respects manual overrides", () => {
    expect(featuresForRcl(3, ["roads"])).not.toContain("roads");
  });
});
