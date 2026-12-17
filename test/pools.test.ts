import { describe, expect, it } from "vitest";
import { HAULER_CONDITIONS, LOW_SHARE, type PoolCtx, WORKER_CONDITIONS } from "../src/pools";
import { emergencyMin, type TaskType } from "../src/tasks";

/** Names of conditions whose `when` passes, in order (targets need game objects). */
function passing(energy: number, cap: number, held: Partial<Record<TaskType, number>> = {}): string[] {
  const x = {
    room: {} as Room,
    creep: {} as Creep,
    carrying: energy > 0,
    low: energy < cap * LOW_SHARE,
    holding: (t: TaskType) => held[t] ?? 0,
  } as PoolCtx;
  return WORKER_CONDITIONS.filter((c) => c.when(x)).map((c) => c.name);
}

describe("WORKER_CONDITIONS", () => {
  it("an empty creep only gathers: dropped, remains, harvest, then stores", () => {
    expect(passing(0, 100)).toEqual([
      "dropped energy",
      "tombstone or ruin with energy",
      "harvesters below free tiles + 1",
      "closest storage or container with energy",
    ]);
  });

  it("a full creep spends in the person's order", () => {
    expect(passing(100, 100)).toEqual([
      "damaged tower or spawn",
      "spawn or tower below minimum",
      "fewer than 2 upgraders",
      "spawn, tower or extension not full",
      "construction site",
      "damaged non-decaying structure",
      "worn road, container or rampart",
      "upgrade",
    ]);
  });

  it("skips the upgrader rule with 2 upgraders", () => {
    expect(passing(100, 100, { upgrade_controller: 2 })).not.toContain("fewer than 2 upgraders");
  });

  it("a low creep tops up before spending, and spends when nothing is left to gather", () => {
    expect(passing(30, 100)[0]).toBe("damaged tower or spawn");
    const names = passing(20, 100);
    expect(names.indexOf("harvesters below free tiles + 1")).toBeLessThan(names.indexOf("damaged tower or spawn"));
    expect(names).toContain("upgrade");
  });

  it("haulers: emergency, fill, stockpile", () => {
    expect(HAULER_CONDITIONS.map((c) => c.name)).toEqual([
      "spawn or tower below minimum",
      "spawn, tower or extension not full",
      "controller container or storage has room",
    ]);
  });
});

describe("emergencyMin", () => {
  const s = (structureType: string, cap: number) => ({ structureType, store: { getCapacity: () => cap } });
  it("spawn 300, tower 500", () => {
    expect(emergencyMin(s("spawn", 300))).toBe(300);
    expect(emergencyMin(s("tower", 1000))).toBe(500);
  });
});
