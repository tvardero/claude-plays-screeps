import { describe, expect, it } from "vitest";
import { populationTargets } from "../src/spawning";

describe("populationTargets", () => {
  it("scales harvesters with sources and adds builders only with sites", () => {
    expect(populationTargets(2, 0, 1)).toEqual({ harvester: 4, upgrader: 2, builder: 0 });
    expect(populationTargets(1, 3, 2)).toEqual({ harvester: 2, upgrader: 3, builder: 2 });
  });
});
