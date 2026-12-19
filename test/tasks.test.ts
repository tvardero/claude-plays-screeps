import { describe, expect, it } from "vitest";
import { ownStoreToRepair, pays, projectedEnergy, repairing, targeting, TASKS, type Task, upgraderRefills } from "../src/tasks";
import { mockGame } from "./setup";

const creep = (energy: number, free: number, near = false) =>
  ({ store: { energy, getFreeCapacity: () => free }, room: {}, pos: { isNearTo: () => near } }) as unknown as Creep;
const task = (over: Partial<Task> = {}): Task => ({ type: "x", since: 0, ...over });
type T = _HasId & { pos: RoomPosition };

describe("TASKS end inside their own logic", () => {
  it("repair ends at its `until` hits or when empty", () => {
    const target = { hits: 500, hitsMax: 1000 } as unknown as T;
    expect(TASKS.repair.ended(creep(50, 0), target, task({ until: 900 }))).toBe(false);
    expect(TASKS.repair.ended(creep(50, 0), target, task({ until: 400 }))).toBe(true);
    expect(TASKS.repair.ended(creep(0, 50), target, task({ until: 900 }))).toBe(true);
  });

  it("gather tasks end only when full, not after a partial load", () => {
    const src = { energy: 1000, pos: {} } as unknown as T;
    const box = { store: { energy: 500 } } as unknown as T;
    expect(TASKS.harvest.ended(creep(2, 48), src, task())).toBe(false);
    expect(TASKS.harvest.ended(creep(50, 0), src, task())).toBe(true);
    // Full but still next to the source: steps away first.
    expect(TASKS.harvest.ended(creep(50, 0, true), src, task())).toBe(false);
    expect(TASKS.harvest.ended(creep(2, 48, true), src, task())).toBe(false);
    expect(TASKS.pickup.ended(creep(2, 48), {} as T, task())).toBe(false);
    expect(TASKS.take.ended(creep(2, 48), box, task())).toBe(false);
    expect(TASKS.take.ended(creep(50, 0), box, task())).toBe(true);
  });

  it("harvest ends when the source is exhausted, take when the store is empty", () => {
    expect(TASKS.harvest.ended(creep(2, 48), { energy: 0 } as unknown as T, task())).toBe(true);
    expect(TASKS.take.ended(creep(2, 48), { store: { energy: 0 } } as unknown as T, task())).toBe(true);
  });

  it("ends when the target is gone; infinite_mine never ends", () => {
    for (const t of ["harvest", "pickup", "take", "build", "repair", "emergency_deliver", "upgrade_controller"] as const) {
      expect(TASKS[t].ended(creep(10, 40), null, task())).toBe(true);
    }
    expect(TASKS.infinite_mine.ended(creep(0, 0), null, task())).toBe(false);
  });

  it("build ends when empty", () => {
    expect(TASKS.build.ended(creep(0, 50), {} as T, task())).toBe(true);
    expect(TASKS.build.ended(creep(10, 40), {} as T, task())).toBe(false);
  });
});

describe("decaying energy", () => {
  it("drops lose ceil(amount / 1000) per tick", () => {
    expect(projectedEnergy(100, 10)).toBe(90);
    expect(projectedEnergy(2000, 1)).toBe(1998);
    expect(projectedEnergy(5, 20)).toBe(0);
  });

  it("tombstones keep their contents until they expire, then decay as a drop", () => {
    expect(projectedEnergy(100, 10, 50)).toBe(100);
    expect(projectedEnergy(100, 10, 4)).toBe(94);
  });

  it("pays when the amount left beats twice the distance", () => {
    expect(pays(21, 10)).toBe(true);
    expect(pays(20, 10)).toBe(false);
    expect(pays(0, 0)).toBe(false);
  });
});

describe("then flags", () => {
  it("gather tasks spend next, spend tasks gather next", () => {
    expect(TASKS.harvest.then).toBe("spend");
    expect(TASKS.pickup.then).toBe("spend");
    expect(TASKS.take.then).toBe("spend");
    for (const t of ["deliver", "emergency_deliver", "build", "repair", "upgrade_controller", "stockpile"] as const) {
      expect(TASKS[t].then).toBe("gather");
    }
    expect(TASKS.infinite_mine.then).toBeUndefined();
  });
});

describe("upgraderRefills", () => {
  it("keeps the dedicated upgraders refilling", () => {
    expect(upgraderRefills(0, 3)).toBe(true);
    expect(upgraderRefills(1, 3)).toBe(true);
  });
  it("sends extra upgraders to build while sites wait", () => {
    expect(upgraderRefills(2, 1)).toBe(false);
    expect(upgraderRefills(2, 0)).toBe(true);
  });
});

describe("ownStoreToRepair", () => {
  const box = { hits: 150_000, hitsMax: 250_000 };
  const link = { hits: 500, hitsMax: 1000 };
  it("picks the most worn store below 80% in repair range", () => {
    expect(ownStoreToRepair(50, [{ s: box, range: 0 }, { s: link, range: 1 }])).toBe(link);
    expect(ownStoreToRepair(50, [{ s: box, range: 0 }, { s: link, range: 4 }])).toBe(box);
  });
  it("skips stores at or above 80% and creeps without energy", () => {
    expect(ownStoreToRepair(50, [{ s: { hits: 800, hitsMax: 1000 }, range: 1 }])).toBeNull();
    expect(ownStoreToRepair(0, [{ s: link, range: 1 }])).toBeNull();
  });
});

describe("repairing", () => {
  it("counts only repair tasks, not deliveries or withdrawals at the same structure", () => {
    const creep = (role: string, type: string, target: string) => ({ memory: { role, homeRoom: "W1N1", currentTask: { type, target, since: 0 } } });
    mockGame({
      time: 4242,
      creeps: {
        h1: creep("hauler", "deliver", "box"),
        h2: creep("hauler", "take", "box"),
        w1: creep("worker", "repair", "road"),
      },
    });
    expect(targeting("box")).toBe(2);
    expect(repairing("box")).toBe(0);
    expect(repairing("road")).toBe(1);
  });
});
