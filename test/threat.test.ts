import { describe, expect, it } from "vitest";
import { barrierTarget, LEAN_TARGET } from "../src/barriers";
import { bodySummary } from "../src/defense";
import {
  damageOutput,
  defenderDamage,
  defendersWanted,
  MAX_DEFENDERS,
  effectiveDamage,
  healPower,
  type Hostile,
  isDangerous,
  netDamage,
  pickAttack,
  pickTowerSpots,
  relation,
  towerPower,
} from "../src/threat";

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

  it("classes enemies", () => {
    expect(isDangerous([part("claim")], false)).toBe(true);
    expect(isDangerous([part("work"), part("move")], false)).toBe(true);
    expect(isDangerous([part("move"), part("heal")], false)).toBe(false);
    expect(isDangerous([part("move"), part("heal")], true)).toBe(true);
    expect(isDangerous([part("move"), part("carry")], true)).toBe(false);
    expect(isDangerous([{ type: "attack", hits: 0 }, part("move")], true)).toBe(false);
    expect(isDangerous([], false, true)).toBe(true);
    expect(damageOutput([part("attack"), part("ranged_attack"), part("work")])).toBe(90);
  });

  it("tells mine, allied and enemy owners apart", () => {
    expect(relation("me", "me", ["a"])).toBe("mine");
    expect(relation("a", "me", ["a"])).toBe("ally");
    expect(relation("b", "me", ["a"])).toBe("enemy");
  });
});

describe("pickAttack", () => {
  const towers = [{ x: 25, y: 25 }];

  it("kills what dies within two ticks first", () => {
    const heal = creep("h", 30, 25, [part("heal"), ...Array.from({ length: 20 }, () => part("move"))]);
    const weak = creep("w", 26, 25, [part("attack"), part("move")]);
    expect(pickAttack(towers, [heal, weak], [heal, weak])?.id).toBe("w");
  });

  it("then prefers healers, then damage output", () => {
    const big = (id: string, p: string) => creep(id, 30, 25, [part(p), ...Array.from({ length: 20 }, () => part("move"))]);
    const att = big("a", "attack");
    const heal = big("h", "heal");
    const rng = big("r", "ranged_attack");
    expect(pickAttack(towers, [att, heal, rng], [att, rng])?.id).toBe("h");
    expect(pickAttack(towers, [rng, att], [att, rng])?.id).toBe("a");
  });

  it("holds fire when healers out-heal the towers, unless my creeps focus the target", () => {
    const heals = Array.from({ length: 13 }, () => part("heal", "XLHO2"));
    const tank = creep("t", 45, 25, [part("attack"), ...heals]);
    expect(netDamage(tank, towers, [tank])).toBeLessThan(0);
    expect(pickAttack(towers, [tank], [tank])).toBeNull();
    expect(pickAttack(towers, [tank], [tank], new Set(["t"]))?.id).toBe("t");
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

describe("defenders", () => {
  const t = { dangerous: 1, heal: 0, towers: 0, cope: false, safeMode: false };
  it("wants one per two enemies and enough damage to beat healing, capped", () => {
    expect(defendersWanted(t, 70)).toBe(1);
    expect(defendersWanted({ ...t, dangerous: 3 }, 70)).toBe(2);
    expect(defendersWanted({ ...t, heal: 140 }, 70)).toBe(3);
    expect(defendersWanted({ ...t, heal: 1000 }, 70)).toBe(MAX_DEFENDERS);
    expect(defendersWanted({ ...t, dangerous: 0 }, 70)).toBe(0);
    expect(defendersWanted({ ...t, cope: true }, 70)).toBe(0);
  });
  it("counts melee and ranged damage", () => {
    expect(defenderDamage(["attack", "attack", "ranged_attack", "move"])).toBe(70);
  });
});
