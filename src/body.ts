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
