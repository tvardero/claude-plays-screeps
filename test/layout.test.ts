import { describe, expect, it } from "vitest";
import { around, buildPriority, floodFill, keepsAccess, key, openTiles, pickNear, range, stampSlots } from "../src/construction/layout";

const open = () => false;

describe("stampSlots", () => {
  it("returns checkerboard tiles outward; next to the anchor only the diagonal corners", () => {
    const anchor = { x: 25, y: 25 };
    const slots = stampSlots(anchor, open, new Set(), 4);
    expect(slots.length).toBeGreaterThan(20);
    for (const s of slots) {
      expect(range(s, anchor)).toBeGreaterThanOrEqual(1);
      expect(Math.abs(s.x + s.y - anchor.x - anchor.y) % 2).toBe(0);
    }
    for (let i = 1; i < slots.length; i++) expect(range(slots[i], anchor)).toBeGreaterThanOrEqual(range(slots[i - 1], anchor));
    const near = slots.filter((s) => range(s, anchor) === 1);
    expect(near).toHaveLength(4);
    for (const s of near) expect(s.x !== anchor.x && s.y !== anchor.y).toBe(true);
  });

  it("skips walls, avoided tiles and the room edge", () => {
    const anchor = { x: 3, y: 3 };
    const avoid = new Set([key(5, 5)]);
    const slots = stampSlots(anchor, (x) => x === 1, avoid, 3);
    expect(slots.some((s) => s.x < 2 || s.y < 2)).toBe(false);
    expect(slots.some((s) => s.x === 5 && s.y === 5)).toBe(false);
  });
});

describe("helpers", () => {
  it("pickNear picks the buildable tile at the given range closest to the target", () => {
    expect(pickNear({ x: 10, y: 10 }, { x: 20, y: 10 }, 1, open)).toEqual({ x: 11, y: 10 });
    expect(pickNear({ x: 10, y: 10 }, { x: 20, y: 10 }, 1, (x) => x === 11)).toEqual({ x: 10, y: 9 });
  });

  it("openTiles counts walkable neighbours", () => {
    expect(openTiles({ x: 10, y: 10 }, open)).toBe(8);
    expect(openTiles({ x: 10, y: 10 }, (_x, y) => y === 9)).toBe(5);
  });

  it("around covers the square", () => {
    expect(around({ x: 5, y: 5 }, 1)).toHaveLength(9);
  });

  it("builds extensions before containers before roads", () => {
    expect(buildPriority("extension")).toBeLessThan(buildPriority("container"));
    expect(buildPriority("container")).toBeLessThan(buildPriority("road"));
  });
});

describe("access checks", () => {
  it("flood fill moves diagonally between diagonal blockers", () => {
    const walls = new Set(["5,4", "4,5"]);
    const fill = floodFill({ x: 4, y: 4 }, (x, y) => walls.has(key(x, y)));
    expect(fill.has(key(5, 5))).toBe(true);
  });

  it("rejects a tile that seals off a target", () => {
    // Corridor at x=10 between walls at x=9 and x=11 for y in 0..49: blocking (10,20) cuts it.
    const blocked = (x: number) => x !== 10;
    expect(keepsAccess({ x: 10, y: 0 }, [{ x: 10, y: 40 }], blocked, { x: 10, y: 20 })).toBe(false);
    expect(keepsAccess({ x: 10, y: 0 }, [{ x: 10, y: 40 }], blocked, { x: 10, y: 45 })).toBe(true);
  });
});
