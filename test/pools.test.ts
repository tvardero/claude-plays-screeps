import { beforeEach, describe, expect, it } from "vitest";
import { HAULER_CONDITIONS, LOW_SHARE, nearEndOfLife, type PoolCtx, WORKER_CONDITIONS } from "../src/pools";
import { emergencyMin, type TaskType } from "../src/tasks";
import { mockGame } from "./setup";

/** Names of conditions whose `when` passes, in order (targets need game objects). */
function passing(energy: number, cap: number, held: Partial<Record<TaskType, number>> = {}, rcl = 2, virtual = false): string[] {
  const x = {
    room: { name: "W1N1", controller: { level: rcl }, find: () => [] } as unknown as Room,
    creep: {} as Creep,
    carrying: energy > 0,
    low: energy < cap * LOW_SHARE,
    holding: (t: TaskType) => held[t] ?? 0,
    virtual,
  } as PoolCtx;
  return WORKER_CONDITIONS.filter((c) => c.when(x)).map((c) => c.name);
}

beforeEach(() => mockGame());

describe("WORKER_CONDITIONS", () => {
  it("an empty creep only gathers: dropped, remains, harvest, then stores", () => {
    expect(passing(0, 100)).toEqual([
      "empty and near end of life",
      "dropped energy",
      "tombstone or ruin with energy",
      "harvesters below free tiles + 1",
      "closest storage or container with energy",
    ]);
  });

  it("lookahead never predicts drops, tombstones or ruins", () => {
    const names = passing(0, 100, {}, 2, true);
    expect(names).not.toContain("dropped energy");
    expect(names).not.toContain("tombstone or ruin with energy");
    expect(names).toContain("harvesters below free tiles + 1");
  });

  it("a full creep spends in the person's order", () => {
    expect(passing(100, 100)).toEqual([
      "damaged tower or spawn",
      "spawn or tower below minimum",
      "barrier about to be lost",
      "fewer than 2 upgraders",
      "spawn, tower or extension not full",
      "construction site",
      "damaged non-decaying structure",
      "worn road or container",
      "barrier below target",
      "unneeded leftover wall",
      "upgrade",
      "stockpile",
    ]);
  });

  it("at RCL 8 the default is stockpile, not upgrade", () => {
    const names = passing(100, 100, { upgrade_controller: 2 }, 8);
    expect(names).not.toContain("upgrade");
    expect(names[names.length - 1]).toBe("stockpile");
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

  it("haulers: emergency, fill, controller container, stockpile, drop", () => {
    expect(HAULER_CONDITIONS.map((c) => c.name)).toEqual([
      "spawn or tower below minimum",
      "tower not full during an attack",
      "spawn, tower or extension not full",
      "controller container has room, below RCL 8",
      "stockpile",
      "nowhere to deposit: drop near a site or the controller",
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

describe("nearEndOfLife", () => {
  it("recycles when the TTL can't cover a cycle plus the walk back", () => {
    expect(nearEndOfLife(100, 10)).toBe(false);
    expect(nearEndOfLife(70, 10)).toBe(true);
    expect(nearEndOfLife(undefined, 10)).toBe(false);
  });
});
