import { describe, expect, it } from "vitest";
import { minCut } from "../src/construction/mincut";

/** Box of natural walls from (10,10) to (30,30) with gaps; protected centre. */
function boxRoom(gaps: [number, number][]) {
  const wall = new Set<string>();
  for (let i = 10; i <= 30; i++) {
    wall.add(`${i},10`);
    wall.add(`${i},30`);
    wall.add(`10,${i}`);
    wall.add(`30,${i}`);
  }
  for (const [x, y] of gaps) wall.delete(`${x},${y}`);
  return (x: number, y: number) => wall.has(`${x},${y}`);
}

describe("minCut", () => {
  it("closes only the gaps of an existing barrier", () => {
    const cut = minCut(boxRoom([[20, 10], [30, 15], [30, 16]]), [{ x: 20, y: 20 }]);
    expect(cut).not.toBeNull();
    expect(cut!.length).toBe(3);
    expect(cut).toEqual(expect.arrayContaining([{ x: 20, y: 10 }, { x: 30, y: 15 }, { x: 30, y: 16 }]));
  });

  it("returns nothing for a sealed area", () => {
    expect(minCut(boxRoom([]), [{ x: 20, y: 20 }])).toEqual([]);
  });

  it("rings the protected tiles in an open room, away from the edge", () => {
    const cut = minCut(() => false, [{ x: 25, y: 25 }])!;
    // Smallest ring around one tile: the 8 neighbours.
    expect(cut.length).toBe(8);
    for (const p of cut) expect(Math.max(Math.abs(p.x - 25), Math.abs(p.y - 25))).toBe(1);
  });

  it("gives up when a protected tile touches an exit", () => {
    expect(minCut(() => false, [{ x: 0, y: 25 }])).toBeNull();
  });
});

describe("minCut inner layers", () => {
  it("finds a second line behind the first, starting from the first line's tiles", () => {
    // Corridor 3 wide (y 20..22) from the left edge to a protected tile at x 40.
    const isWall = (x: number, y: number) => y < 20 || y > 22 || x > 45;
    const outer = minCut(isWall, [{ x: 40, y: 21 }])!;
    expect(outer.length).toBe(3);
    const closed = new Set(outer.map((p) => `${p.x},${p.y}`));
    const inner = minCut((x, y) => isWall(x, y) || closed.has(`${x},${y}`), [{ x: 40, y: 21 }], outer)!;
    expect(inner.length).toBe(3);
    for (const p of inner) expect(closed.has(`${p.x},${p.y}`)).toBe(false);
  });
});

describe("minCut second line", () => {
  it("puts a second barrier on every path from two entrances at once", () => {
    // Terrain closes the area below y 10 except two gaps (x 5-7 and x 40-41); core inside.
    const terrain = (x: number, y: number) =>
      (y === 10 && !(x >= 5 && x <= 7) && !(x >= 40 && x <= 41)) || (y > 10 && (x < 3 || x > 46 || y > 46));
    const core = [{ x: 25, y: 40 }];
    const outer = minCut(terrain, core)!;
    const closed = new Set(outer.map((p) => `${p.x},${p.y}`));
    const second = minCut((x, y) => terrain(x, y) || closed.has(`${x},${y}`), core, outer)!;
    expect(second.length).toBeGreaterThan(0);
    expect(outer.length).toBe(5);
    // The second line alone also seals the core.
    const inner = new Set(second.map((p) => `${p.x},${p.y}`));
    expect(minCut((x, y) => terrain(x, y) || inner.has(`${x},${y}`), core)).toEqual([]);
    for (const p of second) expect(closed.has(`${p.x},${p.y}`)).toBe(false);
  });
});

describe("minCut gap between lines", () => {
  const isWall = (x: number, y: number) => y < 20 || y > 22 || x > 45;
  const outer = () => minCut(isWall, [{ x: 40, y: 21 }])!;
  const gapOf = (line: { x: number; y: number }[]) => (x: number, y: number) =>
    line.some((p) => Math.max(Math.abs(p.x - x), Math.abs(p.y - y)) <= 2);

  it("keeps 2 free tiles between a line and the next, nearest the line before", () => {
    const line = outer();
    const closed = new Set(line.map((p) => `${p.x},${p.y}`));
    const inner = minCut((x, y) => isWall(x, y) || closed.has(`${x},${y}`), [{ x: 40, y: 21 }], line, gapOf(line))!;
    expect(inner.length).toBe(3);
    for (const p of inner) expect(p.x).toBe(line[0].x + 3);
  });

  it("gives up when the core is inside the gap", () => {
    const line = outer();
    const closed = new Set(line.map((p) => `${p.x},${p.y}`));
    const core = [{ x: line[0].x + 2, y: 21 }];
    expect(minCut((x, y) => isWall(x, y) || closed.has(`${x},${y}`), core, line, gapOf(line))).toBeNull();
  });
});

describe("groups", () => {
  it("splits cut tiles into entrances", async () => {
    (globalThis as Record<string, unknown>).FIND_EXIT_TOP ??= 1;
    const { groups } = await import("../src/construction/defense");
    const g = groups([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 10, y: 10 }, { x: 3, y: 3 }]);
    expect(g.map((x) => x.length).sort()).toEqual([1, 3]);
  });
});

describe("facingOutside", () => {
  it("keeps walls that touch the outside, drops inner ones", async () => {
    (globalThis as Record<string, unknown>).FIND_EXIT_TOP ??= 1;
    const { facingOutside } = await import("../src/construction/defense");
    // A wall line across y=5 (x 0..49) and a lone wall at 20,20 behind it.
    const closed = [...Array.from({ length: 50 }, (_, x) => ({ x, y: 5 })), { x: 20, y: 20 }];
    // Only the top edge is open: terrain walls on the other three edges.
    const isWall = (x: number, y: number) => y === 49 || x === 0 || x === 49;
    const kept = facingOutside(closed, isWall);
    expect(kept.some((p) => p.x === 20 && p.y === 20)).toBe(false);
    expect(kept.length).toBe(50);
  });
});

describe("ringTiles", () => {
  it("walls the free tiles next to the controller, skipping terrain and kept tiles", async () => {
    (globalThis as Record<string, unknown>).FIND_EXIT_TOP ??= 1;
    const { ringTiles } = await import("../src/construction/defense");
    const ring = ringTiles({ x: 10, y: 10 }, (x, y) => x === 9, new Set(["11,11"]));
    expect(ring.length).toBe(4);
    expect(ring).not.toContainEqual({ x: 11, y: 11 });
    expect(ringTiles({ x: 2, y: 10 }, () => false, new Set()).every((t) => t.x >= 2)).toBe(true);
  });
});
