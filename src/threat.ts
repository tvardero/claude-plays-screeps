/**
 * Pure threat math for towers (no game objects): tower power by range, a hostile's heal and damage
 * potential from its body (boosts included), and target choice with hold-fire.
 */
import type { Point } from "./construction/layout";

export const range = (a: Point, b: Point): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Tower output at range: full at <= 5, falling linearly to 25% at >= 20 (TOWER_OPTIMAL/FALLOFF_RANGE). */
export function towerPower(full: number, r: number): number {
  if (r <= 5) return full;
  if (r >= 20) return full / 4;
  return full - (full * 3) / 4 * ((r - 5) / 15);
}
export const TOWER_ATTACK = 600;
export const TOWER_HEAL = 400;
export const TOWER_REPAIR = 800;

/** Body part as the game reports it. */
export interface Part {
  type: string;
  hits: number;
  boost?: string | number;
}

/** Heal multiplier of a boost on a HEAL part. */
const HEAL_BOOST: Record<string, number> = { LO: 2, LHO2: 3, XLHO2: 4 };
/** Damage taken multiplier of a boost on a TOUGH part. */
const TOUGH_BOOST: Record<string, number> = { GO: 0.7, GHO2: 0.5, XGHO2: 0.3 };

/** HP healed per tick at range 1 (12 per HEAL part, boosts included); ranged heal is a third of it. */
export function healPower(body: readonly Part[]): number {
  let heal = 0;
  for (const p of body) if (p.type === "heal" && p.hits > 0) heal += 12 * (typeof p.boost === "string" ? HEAL_BOOST[p.boost] ?? 1 : 1);
  return heal;
}

/** Damage that actually lands from `raw` incoming damage, after boosted TOUGH parts absorb their share. */
export function effectiveDamage(body: readonly Part[], raw: number): number {
  let left = raw;
  let dealt = 0;
  for (const p of body) {
    if (left <= 0) break;
    if (p.hits <= 0) continue;
    const mult = p.type === "tough" && typeof p.boost === "string" ? TOUGH_BOOST[p.boost] ?? 1 : 1;
    if (mult === 1) break; // first unboosted live part: the rest lands in full
    // `left` raw damage removes up to left*mult hits from this part.
    const absorbed = Math.min(left, p.hits / mult);
    dealt += absorbed * mult;
    left -= absorbed;
  }
  return dealt + left;
}

/** Threat class: 3 healers, 2 attackers and dismantlers, 1 claimers, 0 harmless (scouts, haulers). */
export function threatClass(body: readonly Part[]): number {
  let cls = 0;
  for (const p of body) {
    if (p.hits <= 0) continue;
    if (p.type === "heal") return 3;
    if (p.type === "attack" || p.type === "ranged_attack" || p.type === "work") cls = 2;
    else if (p.type === "claim" && cls < 1) cls = 1;
  }
  return cls;
}

export interface Hostile extends Point {
  id: string;
  hits: number;
  body: readonly Part[];
}

/**
 * Damage per tick all towers would land on `target` minus what hostile healers in range can heal back
 * (range 0-1 full, 2-3 a third). Positive means the target loses hits.
 */
export function netDamage(target: Hostile, towers: readonly Point[], hostiles: readonly Hostile[]): number {
  let raw = 0;
  for (const t of towers) raw += towerPower(TOWER_ATTACK, range(t, target));
  let heal = 0;
  for (const h of hostiles) {
    const r = range(h, target);
    if (r <= 1) heal += healPower(h.body);
    else if (r <= 3) heal += healPower(h.body) / 3;
  }
  return effectiveDamage(target.body, raw) - heal;
}

/**
 * Focus-fire target for all towers: the highest threat class that towers can out-damage, then the one
 * closest to dying. Harmless creeps only when `shootHarmless`. Null: hold fire (nothing towers can beat).
 */
export function pickTarget(
  towers: readonly Point[],
  hostiles: readonly Hostile[],
  shootHarmless: boolean,
): Hostile | null {
  let best: Hostile | null = null;
  let bestCls = -1;
  let bestTtk = Infinity;
  for (const h of hostiles) {
    const cls = threatClass(h.body);
    if (cls === 0 && !shootHarmless) continue;
    const net = netDamage(h, towers, hostiles);
    if (net <= 0) continue;
    const ttk = h.hits / net;
    if (cls > bestCls || (cls === bestCls && ttk < bestTtk)) {
      best = h;
      bestCls = cls;
      bestTtk = ttk;
    }
  }
  return best;
}

/**
 * Tower spots: greedily picks `n` candidates that maximise the weakest combined tower attack over the
 * `targets` (barrier tiles and core), on top of `fixed` towers already built; ties to the spot closest to `anchor` (shorter refill trips). Pure.
 */
export function pickTowerSpots(
  candidates: readonly Point[],
  targets: readonly Point[],
  n: number,
  anchor: Point,
  fixed: readonly Point[] = [],
): Point[] {
  const chosen: Point[] = [];
  const power = targets.map((t) => fixed.reduce((sum, f) => sum + towerPower(TOWER_ATTACK, range(f, t)), 0));
  const pool = [...candidates];
  while (chosen.length < n && pool.length > 0) {
    let bestI = -1;
    let bestMin = -1;
    let bestSum = -1;
    let bestD = Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      let min = Infinity;
      let sum = 0;
      for (let j = 0; j < targets.length; j++) {
        const p = power[j] + towerPower(TOWER_ATTACK, range(c, targets[j]));
        min = Math.min(min, p);
        sum += p;
      }
      const d = range(c, anchor);
      if (min > bestMin || (min === bestMin && (sum > bestSum || (sum === bestSum && d < bestD)))) {
        bestI = i;
        bestMin = min;
        bestSum = sum;
        bestD = d;
      }
    }
    const c = pool.splice(bestI, 1)[0];
    chosen.push(c);
    targets.forEach((t, j) => (power[j] += towerPower(TOWER_ATTACK, range(c, t))));
  }
  return chosen;
}
