/**
 * Pure threat math for towers (no game objects): tower power by range, a hostile's heal and damage
 * potential from its body (boosts included), enemy classes, and the attack order with hold-fire.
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

/** Who a creep belongs to: every creep is mine, an ally's (`Memory.allies`) or an enemy's. Pure. */
export type Relation = "mine" | "ally" | "enemy";
export function relation(owner: string, me: string, allies: readonly string[]): Relation {
  if (owner === me) return "mine";
  return allies.includes(owner) ? "ally" : "enemy";
}

const live = (body: readonly Part[], type: string): number => body.filter((p) => p.type === type && p.hits > 0).length;

/**
 * Dangerous enemy: live CLAIM, ATTACK, RANGED_ATTACK or WORK parts, or HEAL while another enemy is in the room.
 * Power creeps (no body) always count; pass `power`. Other enemies (scouts, haulers, a lone healer) are harmless. Pure.
 */
export function isDangerous(body: readonly Part[], otherEnemy: boolean, power = false): boolean {
  if (power) return true;
  for (const p of body) {
    if (p.hits <= 0) continue;
    if (p.type === "claim" || p.type === "attack" || p.type === "ranged_attack" || p.type === "work") return true;
    if (p.type === "heal" && otherEnemy) return true;
  }
  return false;
}

/** Unboosted damage per tick: 30 per ATTACK, 10 per RANGED_ATTACK, 50 per WORK (dismantle). Pure. */
export function damageOutput(body: readonly Part[]): number {
  return live(body, "attack") * 30 + live(body, "ranged_attack") * 10 + live(body, "work") * 50;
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

/** A target dying within this many ticks of focused tower fire goes first. */
export const QUICK_KILL_TICKS = 2;

/**
 * Attack order for towers (and later defender creeps), among `candidates`:
 * 1. killable within `QUICK_KILL_TICKS` (hits over net damage after enemy heals and boosted TOUGH),
 * 2. targets my own creeps hit last tick (`focused`), for focus fire,
 * 3. most HEAL, 4. most damage output, 5. soonest dead.
 * Hold fire: a target the towers cannot out-damage is skipped, unless my creeps focus it. Null: nothing to shoot. Pure.
 */
export function pickAttack(
  towers: readonly Point[],
  candidates: readonly Hostile[],
  enemies: readonly Hostile[],
  focused: ReadonlySet<string> = new Set(),
): Hostile | null {
  let best: Hostile | null = null;
  let bestKey: number[] = [];
  for (const h of candidates) {
    const net = netDamage(h, towers, enemies);
    const focus = focused.has(h.id);
    if (net <= 0 && !focus) continue;
    const ttk = net > 0 ? h.hits / net : Infinity;
    const key = [ttk <= QUICK_KILL_TICKS ? 0 : 1, focus ? 0 : 1, -healPower(h.body), -damageOutput(h.body), ttk];
    if (!best || less(key, bestKey)) {
      best = h;
      bestKey = key;
    }
  }
  return best;
}

function less(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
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

// ---------------------------------------------------------------------------------------------------------------
// Defender creeps (src/combat.ts). Spawned only when towers cannot handle the dangerous enemies.

/** What the defense process saw in a room this tick; read by spawning and by defenders. */
export interface ThreatInfo {
  /** Dangerous enemies in the room. */
  dangerous: number;
  /** HP per tick the dangerous enemies can heal (all their HEAL parts at range 1). */
  heal: number;
  /** Towers with energy in the room. */
  towers: number;
  /** Towers out-damage at least one dangerous enemy. */
  cope: boolean;
  /** Safe mode is active: enemies cannot act, so no defenders. */
  safeMode: boolean;
}

/** Defenders per room at most. */
export const MAX_DEFENDERS = 3;

/** Unboosted damage per tick of a defender body at range 1 (ATTACK 30, RANGED_ATTACK 10). Pure. */
export function defenderDamage(body: readonly string[]): number {
  return body.reduce((sum, p) => sum + (p === "attack" ? 30 : p === "ranged_attack" ? 10 : 0), 0);
}

/**
 * Defenders a room wants: none without dangerous enemies, in safe mode, or while towers cope. Otherwise one per
 * two dangerous enemies, and enough damage (`perDefender` each) to beat their healing, up to MAX_DEFENDERS. Pure.
 */
export function defendersWanted(t: ThreatInfo, perDefender: number): number {
  if (t.dangerous === 0 || t.safeMode || t.cope || perDefender <= 0) return 0;
  const want = Math.max(Math.ceil(t.dangerous / 2), Math.ceil((t.heal + 1) / perDefender));
  return Math.min(MAX_DEFENDERS, want);
}

// ---------------------------------------------------------------------------------------------------------------
// Remote defense: danger in a remote room against the remote defenders there.

/** Combat strength of a group of creeps: damage per tick, healing per tick, hits. */
export interface Force {
  dps: number;
  heal: number;
  hits: number;
}

export const NO_FORCE: Force = { dps: 0, heal: 0, hits: 0 };

const ATTACK_BOOST: Record<string, number> = { UH: 2, UH2O: 3, XUH2O: 4 };
const RANGED_BOOST: Record<string, number> = { KO: 2, KHO2: 3, XKHO2: 4 };

/** Force of one creep from its live parts: ATTACK 30, RANGED_ATTACK 10, HEAL 12, boosts included; hits of live parts. Pure. */
export function forceOf(body: readonly Part[]): Force {
  let dps = 0;
  let hits = 0;
  for (const p of body) {
    if (p.hits <= 0) continue;
    hits += p.hits;
    const b = typeof p.boost === "string" ? p.boost : "";
    if (p.type === "attack") dps += 30 * (ATTACK_BOOST[b] ?? 1);
    else if (p.type === "ranged_attack") dps += 10 * (RANGED_BOOST[b] ?? 1);
  }
  return { dps, heal: healPower(body), hits };
}

/** Sum of forces. Pure. */
export function addForce(...fs: readonly Force[]): Force {
  return fs.reduce((a, f) => ({ dps: a.dps + f.dps, heal: a.heal + f.heal, hits: a.hits + f.hits }), NO_FORCE);
}

/** `n` copies of one force. Pure. */
export function scaleForce(f: Force, n: number): Force {
  return { dps: f.dps * n, heal: f.heal * n, hits: f.hits * n };
}

/**
 * Defense holds against danger when it kills the enemy no slower than the enemy kills it (each side's damage net of
 * the other side's healing; no net damage means never). No danger (no damage) always holds. Pure.
 */
export function defenseHolds(defense: Force, danger: Force): boolean {
  if (danger.dps <= 0) return true;
  const weKill = defense.dps > danger.heal ? danger.hits / (defense.dps - danger.heal) : Infinity;
  const theyKill = danger.dps > defense.heal ? defense.hits / (danger.dps - defense.heal) : Infinity;
  return weKill <= theyKill && weKill < Infinity;
}

/** Remote defenders per remote room at most. */
export const MAX_REMOTE_DEFENDERS = 2;

/**
 * More remote defenders (each `unit` strong) a remote room needs on top of `present`: the fewest that make the
 * defense hold against `danger`, 1 for an invader core nobody is fighting, 0 when even `MAX_REMOTE_DEFENDERS` in all
 * cannot hold (the room is left until the enemy is gone). Pure.
 */
export function remoteDefendersWanted(danger: Force, core: boolean, present: Force, presentCount: number, unit: Force): number {
  if (danger.dps > 0 && !defenseHolds(present, danger)) {
    for (let n = 1; presentCount + n <= MAX_REMOTE_DEFENDERS; n++) {
      if (defenseHolds(addForce(present, scaleForce(unit, n)), danger)) return n;
    }
    return 0;
  }
  return core && presentCount === 0 ? 1 : 0;
}
