import { beforeEach, describe, expect, it, vi } from "vitest";
import { runTick } from "../src/core/kernel";
import { STATS_SEGMENT } from "../src/core/stats";
import { mockGame } from "./setup";

describe("runTick", () => {
  beforeEach(() => {
    mockGame();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  it("keeps running after a process throws, in priority order", () => {
    const order: string[] = [];
    runTick([
      { name: "b", priority: 2, run: () => order.push("b") },
      { name: "boom", priority: 1, run: () => { throw new Error("x"); } },
      { name: "a", priority: 0, run: () => order.push("a") },
    ]);
    expect(order).toEqual(["a", "b"]);
    const stats = JSON.parse(RawMemory.segments[STATS_SEGMENT]);
    expect(stats.current.processes.boom.status).toBe("error");
    expect(stats.current.processes.a.status).toBe("ok");
    expect(stats.current.cpu.bucket).toBe(10000);
  });

  it("skips processes when the bucket is low", () => {
    mockGame({ cpu: { limit: 20, bucket: 100, getUsed: () => 0 } });
    const run = vi.fn();
    runTick([{ name: "heavy", priority: 0, minBucket: 5000, run }]);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("CPU shedding", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  it("throttles non-critical processes past the soft budget, keeps critical ones", () => {
    // bucket 500: soft budget is 14, hard is 18 (tickLimit 20 minus reserve).
    mockGame({ cpu: { limit: 20, tickLimit: 20, bucket: 500, getUsed: () => 15 } });
    const crit = vi.fn();
    const opt = vi.fn();
    runTick([
      { name: "crit", priority: 0, critical: true, run: crit },
      { name: "opt", priority: 1, run: opt },
    ]);
    expect(crit).toHaveBeenCalled();
    expect(opt).not.toHaveBeenCalled();
    const stats = JSON.parse(RawMemory.segments[STATS_SEGMENT]);
    expect(stats.current.processes.opt.status).toBe("throttled");
  });

  it("stops even critical processes at the hard budget", () => {
    mockGame({ cpu: { limit: 20, tickLimit: 20, bucket: 0, getUsed: () => 18.5 } });
    const crit = vi.fn();
    runTick([{ name: "crit", priority: 0, critical: true, run: crit }]);
    expect(crit).not.toHaveBeenCalled();
  });
});
