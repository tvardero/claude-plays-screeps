import { describe, expect, it } from "vitest";
import { migrateCreep } from "../src/core/memory";

describe("migrateCreep (v9)", () => {
  it("renames room, drops job fields and keeps a current worker task", () => {
    const task = { type: "build", id: "s1", since: 5 };
    expect(migrateCreep({ role: "worker", room: "E6S27", job: "build", jobSince: 3, working: true, task }, 10)).toEqual({
      role: "worker",
      homeRoom: "E6S27",
      task: { type: "build", target: "s1", since: 5 },
    });
    const current = { type: "build", target: "s1", since: 5 };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: current }, 10).task).toEqual(current);
  });

  it("flattens task.state onto the task", () => {
    const wait = { type: "wait", id: "src", since: 5, state: { range: 2 } };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: wait }, 10).task).toEqual({ type: "wait", target: "src", since: 5, range: 2 });
    const deliver = { type: "deliver", id: "x", since: 5, state: { amount: 50 } };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: deliver }, 10).task).toEqual({ type: "deliver", target: "x", since: 5 });
  });

  it("gives miners a mine task from their source", () => {
    expect(migrateCreep({ role: "miner", room: "E6S27", sourceId: "src", task: { type: "mine", id: "src", since: 1 } }, 10)).toEqual({
      role: "miner",
      homeRoom: "E6S27",
      task: { type: "mine", target: "src", since: 1 },
    });
    expect(migrateCreep({ role: "miner", room: "E6S27", sourceId: "src" }, 10).task).toEqual({ type: "mine", target: "src", since: 10 });
  });

  it("frees idle creeps and old-shaped tasks, keeps a hauler's pickup, maps legacy roles", () => {
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: { type: "idle", since: 1 } }, 10)).toEqual({ role: "worker", homeRoom: "R" });
    expect(migrateCreep({ role: "hauler", homeRoom: "R", task: { type: "take", id: "b", since: 1 } }, 10).task?.type).toBe("take");
    expect(migrateCreep({ role: "harvester", room: "R", task: "harvest" }, 10)).toEqual({ role: "worker", homeRoom: "R" });
  });
});
