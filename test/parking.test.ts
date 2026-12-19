import { describe, expect, it } from "vitest";
import { isChoke, parkSpots, type ParkGrid } from "../src/parking";

/** Grid from rows: '#' wall, '.' open bare, '+' open with a structure (road), 'S' serviced structure (blocks); tiles next to 'S' or '+' are serviced. */
function grid(rows: string[]): ParkGrid {
  const at = (x: number, y: number) => rows[y]?.[x] ?? "#";
  return {
    passable: (x, y) => at(x, y) === "." || at(x, y) === "+",
    bare: (x, y) => at(x, y) === ".",
    serviced: (x, y) => {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (at(x + dx, y + dy) === "S" || at(x + dx, y + dy) === "+") return true;
      return false;
    },
  };
}

describe("isChoke", () => {
  it("flags a tile in a one-wide corridor", () => {
    const g = grid(["#####", "#...#", "#####"]);
    expect(isChoke(2, 1, g.passable)).toBe(true);
  });

  it("does not flag a dead end or an open field", () => {
    const corridor = grid(["#####", "#...#", "#####"]);
    expect(isChoke(1, 1, corridor.passable)).toBe(false);
    const field = grid(["#####", "#...#", "#...#", "#...#", "#####"]);
    expect(isChoke(2, 2, field.passable)).toBe(false);
  });

  it("counts diagonal contact as connected", () => {
    // Neighbors (1,0) and (2,1) touch diagonally, so standing on (1,1) cuts nothing.
    const g = grid(["#.###", "#..##", "#####"]);
    expect(isChoke(1, 1, g.passable)).toBe(false);
  });
});

describe("parkSpots", () => {
  const rows = [
    "##########",
    "#........#",
    "#.S......#",
    "#........#",
    "#++++++++#",
    "#........#",
    "####.#####",
    "#........#",
    "##########",
  ];

  it("skips tiles next to serviced structures, roads and chokes; nearest first", () => {
    const spots = parkSpots(2, 2, 8, grid(rows));
    const has = (x: number, y: number) => spots.some((s) => s.x === x && s.y === y);
    expect(has(1, 1)).toBe(false); // next to S
    expect(has(3, 3)).toBe(false); // next to S
    expect(has(4, 2)).toBe(true);
    expect(has(3, 4)).toBe(false); // road
    expect(has(5, 3)).toBe(false); // next to the road
    expect(has(4, 6)).toBe(false); // choke in the wall gap
    expect(spots[0]).toEqual({ x: 4, y: 1 });
  });
});
