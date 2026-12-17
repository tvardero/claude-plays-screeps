import { describe, expect, it } from "vitest";
import { migrateCreep } from "../src/core/memory";

describe("migrateCreep (v7)", () => {
  it("renames room, drops job fields and keeps a current worker task", () => {
    const task = { type: "build", id: "s1", since: 5 };
    expect(migrateCreep({ role: "worker", room: "E6S27", job: "build", jobSince: 3, working: true, task }, 10)).toEqual({
      role: "worker",
      homeRoom: "E6S27",
      task,
    });
  });

  it("gives miners a mine task from their source", () => {
    expect(migrateCreep({ role: "miner", room: "E6S27", sourceId: "src", task: { type: "mine", since: 1 } }, 10)).toEqual({
      role: "miner",
      homeRoom: "E6S27",
      task: { type: "mine", since: 1 },
    });
    expect(migrateCreep({ role: "miner", room: "E6S27", sourceId: "src" }, 10).task).toEqual({ type: "mine", id: "src", since: 10 });
  });

  it("frees haulers and old-shaped tasks, maps legacy roles", () => {
    expect(migrateCreep({ role: "hauler", room: "R", sourceId: "x", task: { type: "haul", since: 1 } }, 10)).toEqual({ role: "hauler", homeRoom: "R" });
    expect(migrateCreep({ role: "harvester", room: "R", task: "harvest" }, 10)).toEqual({ role: "worker", homeRoom: "R" });
  });
});
