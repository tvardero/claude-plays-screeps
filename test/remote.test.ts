import { describe, expect, it } from "vitest";
import { lootableEnergy, remoteCarry, remoteHaulerBody, remoteRoadTiles, remoteHaulersWanted, remoteMinerBody, remoteRequest, reserverBody, scanDue, SCAN_INTERVAL, type RemoteInfo } from "../src/remote";

const info = (over: Partial<RemoteInfo> = {}): RemoteInfo => ({
  room: "E7S27",
  unsafe: false,
  sources: [
    { id: "a", d: 40, miners: 0 },
    { id: "b", d: 60, miners: 0 },
  ],
  miners: 0,
  haulers: 0,
  reservers: 0,
  reserved: 0,
  loot: 0,
  ...over,
});

describe("remote bodies", () => {
  it("miner: 6 WORK, 1 CARRY, 4 MOVE when affordable, smaller otherwise", () => {
    const b = remoteMinerBody(1300);
    expect(b.filter((p) => p === WORK)).toHaveLength(6);
    expect(b.filter((p) => p === CARRY)).toHaveLength(1);
    expect(b.filter((p) => p === MOVE)).toHaveLength(4);
    expect(remoteMinerBody(500).filter((p) => p === WORK)).toHaveLength(3);
    expect(remoteMinerBody(200)).toEqual([]);
  });

  it("reserver needs 2 CLAIM (1300)", () => {
    expect(reserverBody(1300)).toEqual([CLAIM, CLAIM, MOVE, MOVE]);
    expect(reserverBody(1299)).toEqual([]);
  });
});

describe("remoteHaulersWanted", () => {
  it("counts only mined sources, doubles with a reservation, +1 for loot", () => {
    expect(remoteHaulersWanted(info(), 13)).toBe(0);
    const mined = info({ sources: [{ id: "a", d: 40, miners: 1 }, { id: "b", d: 60, miners: 1 }] });
    expect(remoteCarry(40, 5)).toBe(9);
    expect(remoteHaulersWanted(mined, 13)).toBe(Math.ceil((9 + 13) / 13));
    expect(remoteHaulersWanted({ ...mined, reserved: 3000 }, 13)).toBe(Math.ceil((18 + 26) / 13));
    expect(remoteHaulersWanted({ ...mined, loot: 5000 }, 13)).toBe(3);
  });

  it("caps at 2 per source + 1", () => {
    const far = info({ sources: [{ id: "a", d: 200, miners: 1 }], reserved: 1 });
    expect(remoteHaulersWanted(far, 1)).toBe(3);
  });
});

describe("remoteRequest", () => {
  it("sends one scout-miner to a room never seen", () => {
    const r = remoteRequest(info({ sources: [] }), 1300, 5);
    expect(r?.role).toBe("remote_miner");
    expect(r?.task).toEqual({ type: "remote_mine", room: "E7S27", since: 5 });
    expect(remoteRequest(info({ sources: [], miners: 1 }), 1300, 5)).toBeNull();
  });

  it("miners per source first, then a hauler, a reserver, more haulers", () => {
    expect(remoteRequest(info(), 1300, 1)?.task?.target).toBe("a");
    const mined = info({ sources: [{ id: "a", d: 40, miners: 1 }, { id: "b", d: 60, miners: 1 }], miners: 2 });
    expect(remoteRequest(mined, 1300, 1)?.role).toBe("remote_hauler");
    expect(remoteRequest({ ...mined, haulers: 1 }, 1300, 1)?.role).toBe("reserver");
    expect(remoteRequest({ ...mined, haulers: 1, reservers: 1 }, 1300, 1)?.role).toBe("remote_hauler");
    expect(remoteRequest({ ...mined, haulers: 9, reservers: 1 }, 1300, 1)).toBeNull();
    expect(remoteRequest({ ...mined, haulers: 1, reserved: 4500 }, 1300, 1)?.role).toBe("remote_hauler");
  });

  it("nothing while unsafe", () => {
    expect(remoteRequest(info({ unsafe: true }), 1300, 1)).toBeNull();
  });
});

describe("loot scan", () => {
  it("counts energy only for uncovered stores", () => {
    expect(lootableEnergy({ store: { energy: 300 } }, false)).toBe(300);
    expect(lootableEnergy({ store: { energy: 300 } }, true)).toBe(0);
    expect(lootableEnergy({ store: {} }, false)).toBe(0);
    expect(lootableEnergy({}, false)).toBe(0);
  });

  it("scans after a reset and then every SCAN_INTERVAL ticks", () => {
    expect(scanDue(undefined, 100)).toBe(true);
    expect(scanDue(100, 100 + SCAN_INTERVAL - 1)).toBe(false);
    expect(scanDue(100, 100 + SCAN_INTERVAL)).toBe(true);
  });
});

describe("remote roads", () => {
  it("hauler body: 1 WORK, CARRY+MOVE pairs, 1 extra MOVE", () => {
    const b = remoteHaulerBody(1300);
    expect(b.filter((p) => p === WORK)).toHaveLength(1);
    expect(b.filter((p) => p === CARRY)).toHaveLength(11);
    expect(b.filter((p) => p === MOVE)).toHaveLength(12);
    expect(remoteHaulerBody(200)).toEqual([]);
  });

  it("road tiles: all remote tiles incl. the border, home tiles only near the edge", () => {
    const path = [
      { x: 40, y: 20, roomName: "E6S27" },
      { x: 45, y: 20, roomName: "E6S27" },
      { x: 49, y: 20, roomName: "E6S27" },
      { x: 0, y: 20, roomName: "E7S27" },
      { x: 10, y: 22, roomName: "E7S27" },
    ];
    expect(remoteRoadTiles(path, "E6S27").map((p) => `${p.roomName}:${p.x}`)).toEqual(["E6S27:45", "E6S27:49", "E7S27:0", "E7S27:10"]);
  });
});
