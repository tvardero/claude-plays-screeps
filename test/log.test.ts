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

describe("log ring", () => {
  it("keeps WARN and ERROR lines in segment 92", async () => {
    const { flushLogRing } = await import("../src/core/log");
    mockGame();
    const raw = (globalThis as unknown as { RawMemory: { segments: Record<number, string> } }).RawMemory;
    raw.segments[92] = "";
    log.info("x", "not kept");
    log.warn("x", "kept");
    flushLogRing();
    const saved = JSON.parse(raw.segments[92]) as { entries: { l: string; m: string }[] };
    expect(saved.entries.map((e) => e.m)).toContain("kept");
    expect(saved.entries.map((e) => e.m)).not.toContain("not kept");
  });
});
