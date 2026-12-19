/** Repeats `pattern` as many times as `energy` allows, up to `maxRepeats` and 50 parts. */
export function buildBody(pattern: BodyPartConstant[], energy: number, maxRepeats = 16): BodyPartConstant[] {
  const unitCost = pattern.reduce((sum, p) => sum + BODYPART_COST[p], 0);
  const repeats = Math.min(maxRepeats, Math.floor(energy / unitCost), Math.floor(MAX_CREEP_SIZE / pattern.length));
  const body: BodyPartConstant[] = [];
  for (let i = 0; i < repeats; i++) body.push(...pattern);
  return body;
}

export function bodyCost(body: BodyPartConstant[]): number {
  return body.reduce((sum, p) => sum + BODYPART_COST[p], 0);
}

const WORKER: BodyPartConstant[] = [WORK, CARRY, MOVE];

/**
 * General worker: [WORK, CARRY, MOVE] repeated (up to 5 times), plus an extra CARRY+MOVE
 * when 100+ energy is left over. Keeps 1 MOVE per part off-road.
 */
export function workerBody(energy: number): BodyPartConstant[] {
  const body = buildBody(WORKER, energy, 5);
  if (body.length > 0 && body.length < MAX_CREEP_SIZE - 1 && energy - bodyCost(body) >= 100 && body.length < 15) {
    body.push(CARRY, MOVE);
  }
  return body;
}

/** Static miner: up to 5 WORK (saturates a source) and 1 MOVE, plus a CARRY for links and repairs when affordable. */
export function minerBody(energy: number): BodyPartConstant[] {
  const work = Math.min(5, Math.floor((energy - BODYPART_COST[MOVE]) / BODYPART_COST[WORK]));
  if (work < 1) return [];
  const body: BodyPartConstant[] = Array(work).fill(WORK);
  if (energy - work * BODYPART_COST[WORK] - BODYPART_COST[MOVE] >= BODYPART_COST[CARRY]) body.push(CARRY);
  body.push(MOVE);
  return body;
}

/**
 * Dedicated upgrader: 1 CARRY (it withdraws next to the container every tick), as many WORK as energy
 * allows up to `maxWork`, and 1 MOVE per 4 other parts (it walks once, on roads). Pure.
 */
export function upgraderBody(energy: number, maxWork = MAX_CREEP_SIZE): BodyPartConstant[] {
  let best: BodyPartConstant[] = [];
  for (let work = 1; work <= maxWork; work++) {
    const move = Math.ceil((work + 1) / 4);
    const parts = work + 1 + move;
    const cost = work * BODYPART_COST[WORK] + BODYPART_COST[CARRY] + move * BODYPART_COST[MOVE];
    if (parts > MAX_CREEP_SIZE || cost > energy) break;
    best = [...Array<BodyPartConstant>(work).fill(WORK), CARRY, ...Array<BodyPartConstant>(move).fill(MOVE)];
  }
  return best;
}

/** Hauler: CARRY+MOVE pairs, as many as energy allows up to `maxCarry` (and 16 pairs, 800 capacity). */
export function haulerBody(energy: number, maxCarry = 16): BodyPartConstant[] {
  return buildBody([CARRY, MOVE], energy, Math.max(1, Math.min(16, maxCarry)));
}

/** CARRY parts a source needs to move 10 energy/tick over a path of `distance` tiles. */
export function carryNeeded(distance: number): number {
  return Math.ceil((10 * (2 * distance + 4)) / CARRY_CAPACITY);
}

const DEFENDER: BodyPartConstant[] = [ATTACK, ATTACK, RANGED_ATTACK, MOVE, MOVE, MOVE];

/**
 * Defender: [ATTACK, ATTACK, RANGED_ATTACK, MOVE x3] repeated (melee from a rampart, ranged for kiters), then
 * [ATTACK, MOVE] pairs from what is left. 1 MOVE per part, so it keeps full speed off-road. Combat parts first,
 * MOVE last (damage hits the front parts, so it keeps moving to its rampart). Pure.
 */
export function defenderBody(energy: number): BodyPartConstant[] {
  const units = buildBody(DEFENDER, energy, 8);
  const pairs = buildBody([ATTACK, MOVE], energy - bodyCost(units), Math.floor((MAX_CREEP_SIZE - units.length) / 2));
  const all = [...units, ...pairs];
  return [...all.filter((p) => p !== MOVE), ...all.filter((p) => p === MOVE)];
}

/**
 * Remote defender: the defender unit [ATTACK, ATTACK, RANGED_ATTACK, MOVE x3] repeated (melee for invader cores and
 * brawlers, ranged for kiters), plus HEAL+MOVE when affordable so it heals itself between fights. 1 MOVE per part
 * (no roads), MOVE last. Pure.
 */
export function remoteDefenderBody(energy: number): BodyPartConstant[] {
  const healCost = BODYPART_COST[HEAL] + BODYPART_COST[MOVE];
  const withHeal = buildBody(DEFENDER, energy - healCost, 7);
  const units = withHeal.length > 0 ? withHeal : buildBody(DEFENDER, energy, 8);
  if (units.length === 0) return [];
  const all: BodyPartConstant[] = withHeal.length > 0 ? [...units, HEAL, MOVE] : units;
  return [...all.filter((p) => p !== MOVE), ...all.filter((p) => p === MOVE)];
}
