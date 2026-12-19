import { describe, expect, it } from "vitest";
import { clearFor } from "../src/construction/clear";

describe("clearFor", () => {
  it("removes other players' structures, after their energy", () => {
    expect(clearFor("extension", { type: "rampart", my: false, energy: 0 }, false)).toBe("remove");
    expect(clearFor("road", { type: "extension", my: false, energy: 0 }, true)).toBe("remove");
    expect(clearFor("tower", { type: "storage", my: false, energy: 5000 }, false)).toBe("wait");
  });

  it("keeps own structures and walls", () => {
    expect(clearFor("extension", { type: "tower", my: true, energy: 0 }, false)).toBe("own");
    expect(clearFor("rampart", { type: "spawn", my: true, energy: 300 }, false)).toBe("keep");
    expect(clearFor("extension", { type: "rampart", my: true, energy: 0 }, false)).toBe("keep");
    expect(clearFor("extension", { type: "constructedWall", energy: 0 }, false)).toBe("own");
    expect(clearFor("extension", { type: "controller", my: false, energy: 0 }, false)).toBe("own");
  });

  it("roads give way to buildings unless planned", () => {
    expect(clearFor("extension", { type: "road", energy: 0 }, false)).toBe("remove");
    expect(clearFor("extension", { type: "road", energy: 0 }, true)).toBe("own");
    expect(clearFor("container", { type: "road", energy: 0 }, false)).toBe("keep");
    expect(clearFor("road", { type: "road", energy: 0 }, false)).toBe("keep");
  });

  it("leftover containers go once emptied", () => {
    expect(clearFor("extension", { type: "container", energy: 0 }, false)).toBe("remove");
    expect(clearFor("road", { type: "container", energy: 200 }, true)).toBe("wait");
    expect(clearFor("container", { type: "container", energy: 200 }, false)).toBe("keep");
  });
});
