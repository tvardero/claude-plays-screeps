/**
 * CPU budget and room importance: when CPU runs short the tick sheds work by priority instead of hitting
 * the hard tick limit (which aborts the whole tick: no creep moves, Memory changes lost).
 *
 * - Hard budget: `tickLimit - RESERVE`. Nothing starts past it; the reserve covers stats, the log flush and
 *   Memory serialization after the loop.
 * - Soft budget: shrinks with the bucket so a low bucket refills. Optional work stops at it.
 * - Critical work (critical processes, creeps of critical rooms) runs up to the hard budget.
 * - Rooms run in importance order; critical rooms are the most important owned room and any owned room
 *   in DEFENSE mode (`hostiles` below; see src/defense.ts).
 */

/** CPU kept free for end-of-tick work (stats, log ring, Memory serialization). */
export const RESERVE = 2;

/** Soft CPU budget for a tick. Pure. */
export function softBudget(limit: number, tickLimit: number, bucket: number): number {
  const hard = tickLimit - RESERVE;
  let soft: number;
  if (bucket >= 7000) soft = hard;
  else if (bucket >= 3000) soft = limit * 1.5;
  else if (bucket >= 1000) soft = limit;
  else soft = limit * 0.7;
  return Math.min(soft, hard);
}

const tickLimit = (): number => Game.cpu.tickLimit || Game.cpu.limit;

export function hardBudget(): number {
  return tickLimit() - RESERVE;
}

export function cpuSoftLeft(): boolean {
  return Game.cpu.getUsed() < softBudget(Game.cpu.limit, tickLimit(), Game.cpu.bucket);
}

export function cpuHardLeft(): boolean {
  return Game.cpu.getUsed() < hardBudget();
}

/** May work start now: critical work up to the hard budget, the rest up to the soft one. */
export function mayRun(critical: boolean): boolean {
  return critical ? cpuHardLeft() : cpuSoftLeft();
}

export interface RoomFacts {
  name: string;
  owned: boolean;
  rcl: number;
  hostiles: boolean;
  spawns: number;
}

/** Importance score, higher first: under attack, owned, has spawns, RCL. Pure. */
export function importance(r: RoomFacts): number {
  return (r.hostiles && r.owned ? 1000 : 0) + (r.owned ? 100 : 0) + (r.spawns > 0 ? 20 : 0) + r.rcl;
}

/** Room names by importance and the critical set (top owned room, owned rooms under attack). Pure. */
export function rank(rooms: RoomFacts[]): { order: string[]; critical: Set<string> } {
  const sorted = [...rooms].sort((a, b) => importance(b) - importance(a) || a.name.localeCompare(b.name));
  const critical = new Set<string>();
  const top = sorted.find((r) => r.owned);
  if (top) critical.add(top.name);
  for (const r of sorted) if (r.owned && r.hostiles) critical.add(r.name);
  return { order: sorted.map((r) => r.name), critical };
}

const ranked = { time: -1, order: [] as string[], critical: new Set<string>(), pos: {} as Record<string, number> };

function refresh(): void {
  if (ranked.time === Game.time) return;
  const facts: RoomFacts[] = Object.values(Game.rooms).map((room) => {
    const ctrl = room.controller;
    const owned = !!ctrl?.my;
    return {
      name: room.name,
      owned,
      rcl: owned ? ctrl!.level : 0,
      hostiles: owned && Memory.rooms?.[room.name]?.defense !== undefined,
      spawns: owned ? room.find(FIND_MY_SPAWNS).length : 0,
    };
  });
  const r = rank(facts);
  ranked.time = Game.time;
  ranked.order = r.order;
  ranked.critical = r.critical;
  ranked.pos = {};
  r.order.forEach((n, i) => (ranked.pos[n] = i));
}

/** Visible rooms, most important first (cached per tick). */
export function roomsByImportance(): Room[] {
  refresh();
  return ranked.order.map((n) => Game.rooms[n]).filter((r): r is Room => !!r);
}

export function isCriticalRoom(name: string): boolean {
  refresh();
  return ranked.critical.has(name);
}

/** Rank of a room; unknown (not visible) rooms go last. */
export function roomRank(name: string): number {
  refresh();
  return ranked.pos[name] ?? ranked.order.length;
}

/** Creeps by home-room importance, then role (miners and haulers keep the economy going). Pure. */
export const ROLE_ORDER: Record<string, number> = { miner: 0, hauler: 1, worker: 2, upgrader: 3 };

export function orderCreeps<T extends { memory: { role: string; homeRoom: string } }>(
  creeps: T[],
  rankOf: (room: string) => number,
): T[] {
  const role = (c: T) => ROLE_ORDER[c.memory.role] ?? 9;
  return [...creeps].sort((a, b) => rankOf(a.memory.homeRoom) - rankOf(b.memory.homeRoom) || role(a) - role(b));
}

/** Rooms or creeps skipped this tick for lack of CPU, for stats. */
export const shed = { time: -1, rooms: 0, creeps: 0 };

export function noteShed(kind: "rooms" | "creeps"): void {
  if (shed.time !== Game.time) {
    shed.time = Game.time;
    shed.rooms = 0;
    shed.creeps = 0;
  }
  shed[kind]++;
}
