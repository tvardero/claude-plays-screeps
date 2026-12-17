import { describe, expect, it } from "vitest";
import { bubble, TASK_ICONS } from "../src/roles/common";

describe("bubble", () => {
  it("is emoji plus text within 10 characters, never splitting an emoji", () => {
    for (const name of Object.keys(TASK_ICONS)) {
      const text = bubble(name);
      expect(text.length).toBeLessThanOrEqual(10);
      expect(text).toBe(`${TASK_ICONS[name]} ${name}`);
    }
  });
});
