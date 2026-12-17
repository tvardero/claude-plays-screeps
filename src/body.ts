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
