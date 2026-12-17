import { describe, expect, it } from "vitest";
import { migrateCreep } from "../src/core/memory";

describe("migrateCreep (v13)", () => {
  it("renames room, drops job fields and keeps a current worker task", () => {
    const task = { type: "build", id: "s1", since: 5 };
    expect(migrateCreep({ role: "worker", room: "E6S27", job: "build", jobSince: 3, working: true, task }, 10)).toEqual({
      role: "worker",
      homeRoom: "E6S27",
      currentTask: { type: "build", target: "s1", since: 5 },
    });
    const current = { type: "build", target: "s1", since: 5 };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: current }, 10).currentTask).toEqual(current);
  });

  it("flattens task.state onto the task, turns wait into harvest", () => {
    const wait = { type: "wait", id: "src", since: 5, state: { range: 2 } };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: wait }, 10).currentTask).toEqual({ type: "harvest", target: "src", since: 5 });
    const deliver = { type: "deliver", id: "x", since: 5, state: { amount: 50 } };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: deliver }, 10).currentTask).toEqual({ type: "deliver", target: "x", since: 5 });
  });

  it("gives miners a mine task from their source", () => {
    expect(migrateCreep({ role: "miner", room: "E6S27", sourceId: "src", task: { type: "mine", id: "src", since: 1 } }, 10)).toEqual({
      role: "miner",
      homeRoom: "E6S27",
      currentTask: { type: "infinite_mine", target: "src", since: 1 },
    });
    expect(migrateCreep({ role: "miner", room: "E6S27", sourceId: "src" }, 10).currentTask).toEqual({ type: "infinite_mine", target: "src", since: 10 });
  });

  it("frees idle creeps and old-shaped tasks, keeps a hauler's pickup, maps legacy roles", () => {
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: { type: "idle", since: 1 } }, 10)).toEqual({ role: "worker", homeRoom: "R" });
    expect(migrateCreep({ role: "hauler", homeRoom: "R", task: { type: "take", id: "b", since: 1 } }, 10).currentTask?.type).toBe("take");
    expect(migrateCreep({ role: "harvester", room: "R", task: "harvest" }, 10)).toEqual({ role: "worker", homeRoom: "R" });
  });

  it("renames upgrade and turns the recycle flag into a recycle_self task", () => {
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: { type: "upgrade", target: "c", since: 1 } }, 10).currentTask).toEqual({
      type: "upgrade_controller",
      target: "c",
      since: 1,
    });
    expect(migrateCreep({ role: "worker", homeRoom: "R", recycle: true, task: { type: "build", since: 1 } } as never, 10)).toEqual({
      role: "worker",
      homeRoom: "R",
      currentTask: { type: "recycle_self", since: 10 },
    });
  });

  it("turns a v10 wait with its tile into harvest", () => {
    const wait = { type: "wait", target: "s", since: 1, x: 3, y: 4 };
    expect(migrateCreep({ role: "worker", homeRoom: "R", task: wait }, 10).currentTask).toEqual({ type: "harvest", target: "s", since: 1 });
  });

  it("turns stock into deliver", () => {
    expect(migrateCreep({ role: "hauler", homeRoom: "R", task: { type: "stock", target: "b", since: 1 } }, 10).currentTask).toEqual({
      type: "deliver",
      target: "b",
      since: 1,
    });
  });
});
