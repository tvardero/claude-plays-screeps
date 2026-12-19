import { describe, expect, it } from "vitest";
import { bodyCost, remoteDefenderBody } from "../src/body";
import { remoteRequest, type RemoteInfo } from "../src/remote";
import { addForce, defenseHolds, forceOf, NO_FORCE, remoteDefendersWanted, scaleForce } from "../src/threat";
import { remoteTargetKey } from "../src/combat";

const parts = (...types: string[]) => types.map((type) => ({ type, hits: 100 }));
const invader = forceOf(parts("attack", "attack", "move", "move")); // 60 dps, 400 hits

const info = (over: Partial<RemoteInfo> = {}): RemoteInfo => ({
  room: "E7S27",
  unsafe: false,
  sources: [{ id: "a", d: 40, miners: 1 }],
  miners: 1,
  haulers: 1,
  reservers: 1,
  reserved: 4500,
  loot: 0,
  ...over,
});

describe("remote defense", () => {
  it("force from live parts with boosts", () => {
    expect(forceOf([{ type: "attack", hits: 100, boost: "UH" }, { type: "ranged_attack", hits: 100 }, { type: "heal", hits: 100 }, { type: "attack", hits: 0 }])).toEqual({ dps: 70, heal: 12, hits: 300 });
  });
  it("defense holds when it kills no slower than it dies", () => {
    expect(defenseHolds(NO_FORCE, NO_FORCE)).toBe(true);
    expect(defenseHolds(NO_FORCE, invader)).toBe(false);
    expect(defenseHolds({ dps: 120, heal: 12, hits: 1500 }, invader)).toBe(true);
    // Enemy heals faster than we hit: never holds.
    expect(defenseHolds({ dps: 30, heal: 0, hits: 5000 }, { dps: 10, heal: 36, hits: 300 })).toBe(false);
  });
  it("defenders wanted: fewest that hold, 1 for a core, none when hopeless", () => {
    const unit = { dps: 60, heal: 0, hits: 600 };
    expect(remoteDefendersWanted(invader, false, NO_FORCE, 0, unit)).toBe(1);
    expect(remoteDefendersWanted(scaleForce(invader, 2), false, NO_FORCE, 0, unit)).toBe(2);
    expect(remoteDefendersWanted(scaleForce(invader, 10), false, NO_FORCE, 0, unit)).toBe(0);
    expect(remoteDefendersWanted(invader, false, unit, 1, unit)).toBe(0);
    expect(remoteDefendersWanted(NO_FORCE, true, NO_FORCE, 0, unit)).toBe(1);
    expect(remoteDefendersWanted(NO_FORCE, true, unit, 1, unit)).toBe(0);
  });
  it("body: defender units plus HEAL, MOVE last", () => {
    const b = remoteDefenderBody(1300);
    expect(bodyCost(b)).toBeLessThanOrEqual(1300);
    expect(b.filter((p) => p === HEAL)).toHaveLength(1);
    expect(b.filter((p) => p === ATTACK)).toHaveLength(4);
    expect(b.slice(b.indexOf(MOVE)).every((p) => p === MOVE)).toBe(true);
    expect(remoteDefenderBody(500)).not.toContain(HEAL);
    expect(remoteDefenderBody(300)).toEqual([]);
  });
  it("spawn: defender first under danger or a core, none while taken", () => {
    expect(remoteRequest(info({ danger: invader, unsafe: true }), 1300, 1)?.role).toBe("remote_defender");
    expect(remoteRequest(info({ danger: invader, unsafe: true }), 1300, 1)?.task).toMatchObject({ type: "remote_defend", room: "E7S27" });
    expect(remoteRequest(info({ core: true }), 1300, 1)?.role).toBe("remote_defender");
    expect(remoteRequest(info({ danger: invader, taken: true }), 1300, 1)).toBeNull();
    const guard = forceOf(parts(...remoteDefenderBody(1300)));
    expect(remoteRequest(info({ danger: invader, unsafe: true, defenders: 1, defense: addForce(guard) }), 1300, 1)).toBeNull();
  });
  it("targets healers, then damage, then closest", () => {
    const keys = [
      { heal: 0, dps: 60, range: 1 },
      { heal: 12, dps: 0, range: 5 },
    ].map(remoteTargetKey);
    expect(keys[1][0]).toBeLessThan(keys[0][0]);
  });
});
