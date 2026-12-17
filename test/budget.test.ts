import { describe, expect, it } from "vitest";
import { orderCreeps, rank, RESERVE, softBudget } from "../src/core/budget";

describe("softBudget", () => {
  it("shrinks with the bucket and never passes the hard budget", () => {
    expect(softBudget(20, 500, 10000)).toBe(500 - RESERVE);
    expect(softBudget(20, 500, 5000)).toBe(30);
    expect(softBudget(20, 500, 2000)).toBe(20);
    expect(softBudget(20, 20, 0)).toBe(14);
    expect(softBudget(20, 20, 5000)).toBe(20 - RESERVE);
  });
});

describe("rank", () => {
  const room = (name: string, o: Partial<{ owned: boolean; rcl: number; hostiles: boolean; spawns: number }>) => ({
    name, owned: false, rcl: 0, hostiles: false, spawns: 0, ...o,
  });

  it("puts rooms under attack first, then owned by spawns and RCL, remotes last", () => {
    const r = rank([
      room("remote", {}),
      room("low", { owned: true, rcl: 2, spawns: 1 }),
      room("home", { owned: true, rcl: 5, spawns: 2 }),
      room("attacked", { owned: true, rcl: 1, hostiles: true }),
    ]);
    expect(r.order).toEqual(["attacked", "home", "low", "remote"]);
    expect([...r.critical].sort()).toEqual(["attacked"]);
  });

  it("marks the top owned room critical in peace", () => {
    const r = rank([room("a", { owned: true, rcl: 3, spawns: 1 }), room("b", { owned: true, rcl: 4, spawns: 1 })]);
    expect([...r.critical]).toEqual(["b"]);
  });
});

describe("orderCreeps", () => {
  it("orders by home room rank, then miners, haulers, workers", () => {
    const c = (homeRoom: string, role: string) => ({ memory: { homeRoom, role }, id: `${homeRoom}-${role}` });
    const rk: Record<string, number> = { A: 0, B: 1 };
    const out = orderCreeps([c("B", "miner"), c("A", "worker"), c("A", "miner"), c("X", "hauler")], (r) => rk[r] ?? 9);
    expect(out.map((x) => x.id)).toEqual(["A-miner", "A-worker", "B-miner", "X-hauler"]);
  });
});
