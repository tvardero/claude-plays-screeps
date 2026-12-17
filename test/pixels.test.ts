import { describe, expect, it } from "vitest";
import { ema } from "../src/pixels";

describe("ema", () => {
  it("starts at the first value and moves 2% toward new ones", () => {
    expect(ema(0, 4, 0)).toBe(4);
    expect(ema(4, 14, 10)).toBeCloseTo(4.2);
  });
});
