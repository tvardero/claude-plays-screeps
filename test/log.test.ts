import { describe, expect, it, vi } from "vitest";
import { log } from "../src/core/log";
import { mockGame } from "./setup";

describe("log", () => {
  it("writes plain text with level prefix", () => {
    mockGame();
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    log.warn("scope", "msg");
    expect(spy).toHaveBeenCalledWith("[100] WARN scope: msg");
    spy.mockRestore();
  });
});
