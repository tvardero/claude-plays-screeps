import { describe, expect, it } from "vitest";
import { around, buildPriority, key, openTiles, pickNear, range, stampSlots } from "../src/construction/layout";

const open = () => false;

describe("stampSlots", () => {
  it("returns checkerboard tiles from range 2 outward, never next to the anchor", () => {
    const anchor = { x: 25, y: 25 };
    const slots = stampSlots(anchor, open, new Set(), 4);
    expect(slots.length).toBeGreaterThan(20);
    for (const s of slots) {
      expect(range(s, anchor)).toBeGreaterThanOrEqual(2);
      expect(Math.abs(s.x + s.y - anchor.x - anchor.y) % 2).toBe(0);
    }
    for (let i = 1; i < slots.length; i++) expect(range(slots[i], anchor)).toBeGreaterThanOrEqual(range(slots[i - 1], anchor));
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
