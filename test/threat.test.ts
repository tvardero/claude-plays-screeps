import { describe, expect, it } from "vitest";
import { barrierTarget, LEAN_TARGET } from "../src/barriers";
import { bodySummary } from "../src/defense";
import { effectiveDamage, healPower, type Hostile, netDamage, pickTarget, pickTowerSpots, threatClass, towerPower } from "../src/threat";

const part = (type: string, boost?: string) => ({ type, hits: 100, boost });
const creep = (id: string, x: number, y: number, body: ReturnType<typeof part>[], hits = body.length * 100): Hostile => ({
  id, x, y, hits, body,
});

describe("tower math", () => {
  it("falls off linearly from range 5 to 20", () => {
    expect(towerPower(600, 3)).toBe(600);
    expect(towerPower(600, 20)).toBe(150);
    expect(towerPower(600, 30)).toBe(150);
    expect(towerPower(600, 12.5)).toBe(375);
  });

  it("counts boosted heal and tough", () => {
    expect(healPower([part("heal"), part("heal", "XLHO2")])).toBe(60);
    expect(effectiveDamage([part("tough", "XGHO2"), part("move")], 600)).toBeCloseTo(100 + 600 - 100 / 0.3);
    expect(effectiveDamage([part("tough"), part("move")], 600)).toBe(600);
  });

  it("classes threats", () => {
    expect(threatClass([part("move"), part("heal")])).toBe(3);
    expect(threatClass([part("work"), part("move")])).toBe(2);
    expect(threatClass([part("claim")])).toBe(1);
    expect(threatClass([part("move"), part("carry")])).toBe(0);
    expect(threatClass([{ type: "heal", hits: 0 }, part("move")])).toBe(0);
  });
});

describe("pickTarget", () => {
  const towers = [{ x: 25, y: 25 }];

  it("prefers healers over attackers", () => {
    const att = creep("a", 26, 25, [part("attack"), part("move")]);
    const heal = creep("h", 30, 25, [part("heal"), part("move")]);
    expect(pickTarget(towers, [att, heal], false)?.id).toBe("h");
  });

  it("holds fire when healers out-heal the towers", () => {
    const heals = Array.from({ length: 13 }, () => part("heal", "XLHO2"));
    const tank = creep("t", 45, 25, [part("attack"), ...heals]);
    expect(netDamage(tank, towers, [tank])).toBeLessThan(0);
    expect(pickTarget(towers, [tank], true)).toBeNull();
  });

  it("skips harmless creeps unless allowed", () => {
    const scout = creep("s", 26, 25, [part("move")]);
    expect(pickTarget(towers, [scout], false)).toBeNull();
    expect(pickTarget(towers, [scout], true)?.id).toBe("s");
  });
});

describe("pickTowerSpots", () => {
  it("leans toward the far barrier while staying among candidates", () => {
    const candidates = [{ x: 20, y: 20 }, { x: 25, y: 15 }, { x: 25, y: 25 }];
    const spots = pickTowerSpots(candidates, [{ x: 25, y: 2 }, { x: 25, y: 25 }], 1, { x: 25, y: 25 });
    expect(spots).toEqual([{ x: 25, y: 15 }]);
  });
});

describe("barrierTarget", () => {
  it("scales with RCL and caps without a storage reserve", () => {
    expect(barrierTarget(1, 0)).toBe(0);
    expect(barrierTarget(3, 0)).toBe(20_000);
    expect(barrierTarget(7, 0)).toBe(LEAN_TARGET);
    expect(barrierTarget(7, 100_000)).toBe(1_500_000);
  });
});

describe("bodySummary", () => {
  it("counts parts and boosts", () => {
    expect(bodySummary([part("work"), part("work"), part("move", "ZO")])).toBe("2W 1M (1 boosted)");
  });
});
