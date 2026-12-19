import { describe, expect, it } from "vitest";
import { HISTORY_MAX, HISTORY_MIN, SegmentLog, nextCap, pageLines, pagesToDrop, pressure } from "../src/core/history";
import { buildLine, creepLine } from "../src/history";
import { mockGame } from "./setup";

const g = globalThis as unknown as { Game: { time: number }; Memory: Memory; RawMemory: { segments: Record<number, string> } };

describe("history caps", () => {
  it("shrinks gradually under pressure down to 200 and grows back", () => {
    expect(nextCap(10000, 0.9)).toBe(8000);
    expect(nextCap(250, 0.9)).toBe(HISTORY_MIN);
    expect(nextCap(5000, 0.7)).toBe(5000);
    expect(nextCap(9500, 0.1)).toBe(HISTORY_MAX);
    expect(nextCap(200, 0.1)).toBe(220);
  });

  it("measures pressure from Memory size or heap", () => {
    expect(pressure(1024 * 1024)).toBeCloseTo(0.5);
    expect(pressure(0, 90, 100)).toBeCloseTo(0.9);
  });

  it("drops whole oldest pages, never the newest", () => {
    expect(pagesToDrop([[1, 1, 100], [2, 2, 100], [3, 3, 50]], 200)).toBe(1);
    expect(pagesToDrop([[1, 1, 500]], 200)).toBe(0);
    expect(pageLines(200)).toBe(40);
    expect(pageLines(10000)).toBe(2000);
  });
});

describe("SegmentLog", () => {
  it("appends lines to pages, rolls pages and trims to the cap", () => {
    mockGame({ time: 5 });
    const h = new SegmentLog("creep", [1, 2, 3, 4, 5, 6, 7, 8]);
    h.index().cap = 200; // 40 lines a page
    for (let i = 0; i < 300; i++) h.push(`line ${i}`);
    h.flush();
    const idx = g.Memory.history!.creep!;
    expect(idx.pages.reduce((s, p) => s + p[2], 0)).toBeLessThanOrEqual(200);
    const newest = idx.pages[idx.pages.length - 1];
    expect(g.RawMemory.segments[newest[0]].split("\n")[0]).toBe(`#creep ${newest[1]}`);
    expect(g.RawMemory.segments[newest[0]]).toContain("line 299");
  });

  it("continues the newest page after a global reset", () => {
    mockGame({ time: 0 });
    const a = new SegmentLog("build", [10, 11]);
    a.push("a1");
    a.flush();
    const b = new SegmentLog("build", [10, 11]);
    b.push("b1");
    g.Game.time = 5;
    b.flush();
    expect(g.RawMemory.segments[10]).toBe("#build 1\na1\nb1");
    expect(g.Memory.history!.build!.pages).toEqual([[10, 1, 2]]);
  });
});

describe("history lines", () => {
  it("formats a creep line", () => {
    const task = { type: "harvest", since: 100, reason: "need energy" } as CreepTask;
    expect(creepLine(115, "W1", "worker", task, "source@24,31", "done", "E6S27:25,25", "E6S27:24,30", 7, 0.456)).toBe(
      "115|W1|worker|harvest|source@24,31|need energy|done|E6S27:25,25>24,30|7|100|15|0.46",
    );
  });

  it("formats a build line", () => {
    expect(buildLine(150, "E6S27", "site", "extension@20,30", "extensions rcl2", 100, "built")).toBe(
      "150|E6S27|site|extension@20,30|extensions rcl2|100|150|50|built",
    );
  });
});

describe("colony lines", () => {
  it("reports controller progress and rate since the last sample", async () => {
    const { ctrlDetail, colonyLine } = await import("../src/history");
    expect(ctrlDetail(3, 5000, 135000, 20000, { tick: 100, progress: 4000, level: 3 }, 200)).toBe(
      "rcl=3 progress=5000/135000 pct=3.7 rate=10.0/t downgrade=20000",
    );
    expect(ctrlDetail(4, 10, 405000, 40000, { tick: 100, progress: 4000, level: 3 }, 200)).toContain("rate=?/t");
    expect(colonyLine(5, "E6S27", "safemode", "off")).toBe("5|E6S27|safemode|off");
  });
});

describe("death cause", () => {
  it("tells recycled, old age, killed and unknown apart", async () => {
    const { deathCause } = await import("../src/history");
    const life = { tick: 99, ttl: 500, damaged: false, hostiles: [] as string[], pos: "E7S27:21,25" };
    expect(deathCause(life, "recycle_self", 100)).toBe("recycled");
    expect(deathCause({ ...life, ttl: 2 }, "harvest", 100)).toBe("oldagedeath");
    expect(deathCause({ ...life, damaged: true }, "harvest", 100)).toBe("killed");
    expect(deathCause({ ...life, hostiles: ["Invader"] }, undefined, 100)).toBe("killed");
    expect(deathCause({ ...life, damaged: true }, "recycle_self", 100)).toBe("killed");
    expect(deathCause(life, "harvest", 100)).toBe("unknowndeath");
    expect(deathCause(undefined, "harvest", 100)).toBe("unknowndeath");
    expect(deathCause({ ...life, ttl: 2 }, "recycle_self", 100)).toBe("oldagedeath");
  });
});

describe("death message", () => {
  it("names the creep, place, task and hostile owners", async () => {
    const { deathMessage } = await import("../src/history");
    const mem = { role: "remote_miner", homeRoom: "E6S27", currentTask: { type: "remote_mine", since: 1 } } as unknown as CreepMemory;
    const life = { tick: 99, ttl: 500, damaged: true, hostiles: ["Invader"], pos: "E7S27:21,25" };
    expect(deathMessage("rm1", mem, "killed", life, 100)).toBe(
      "rm1 (remote_miner, home E6S27) killed at E7S27:21,25 (seen 1 ticks ago), task remote_mine, hurt, hostiles: Invader",
    );
    expect(deathMessage("rm1", { ...mem, currentTask: undefined }, "unknowndeath", undefined, 100)).toBe(
      "rm1 (remote_miner, home E6S27) unknowndeath (not seen since a global reset), task idle",
    );
  });
});
