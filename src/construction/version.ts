/**
 * Building planner versions, `vMAJOR.MINOR`, stored with every room the bot plans (owned rooms in their plan in
 * segment 91, remote rooms in `Memory.remotes[room].ver`). A room keeps the version it was planned with.
 *
 * - Minor: compatible change. A room on an older minor of the same major is upgraded in place: the plan parts listed
 *   in `MINOR_REDO` for every minor in between are dropped and planned again, the rest of the layout stays.
 * - Major: a completely different layout, not compatible with any other major. A room on another major keeps its
 *   plan as is and gets no new sites until it is replanned by hand (`Memory.replanRooms`).
 */

/** Plan parts a minor upgrade can redo. */
export type PlanPart = "layout" | "roads" | "links" | "defense" | "remoteRoads";

export interface PlannerVersion {
  major: number;
  minor: number;
}

/** Bump `minor` (with a `MINOR_REDO` entry) for a compatible change, `major` (minor back to 0) for a new layout. */
export const PLANNER_VERSION: PlannerVersion = { major: 1, minor: 0 };

/** Per major: minor -> parts to redo when a room upgrades to that minor. */
export const MINOR_REDO: Record<number, Record<number, PlanPart[]>> = {
  1: {},
};

/** Version every plan made before versioning gets (the layout live at the time). */
export const FIRST_VERSION = "v1.0";

export function formatVersion(v: PlannerVersion): string {
  return `v${v.major}.${v.minor}`;
}

/** "v1.2" -> { major: 1, minor: 2 }; null when malformed. */
export function parseVersion(s: string | undefined): PlannerVersion | null {
  const m = /^v(\d+)\.(\d+)$/.exec(s ?? "");
  return m ? { major: Number(m[1]), minor: Number(m[2]) } : null;
}

export const CURRENT_VERSION = formatVersion(PLANNER_VERSION);

export type VersionCheck =
  | { kind: "current" }
  /** Same major, older minor: redo these parts, then store the current version. */
  | { kind: "upgrade"; redo: PlanPart[] }
  /** Other major (or newer minor, after a rollback, or malformed): leave the room's plan alone. */
  | { kind: "incompatible" };

/** What to do with a room planned at `stored` under the planner at `current`. Pure. */
export function checkVersion(
  stored: string | undefined,
  current: PlannerVersion = PLANNER_VERSION,
  redo: Record<number, Record<number, PlanPart[]>> = MINOR_REDO,
): VersionCheck {
  const v = parseVersion(stored);
  if (!v || v.major !== current.major || v.minor > current.minor) return { kind: "incompatible" };
  if (v.minor === current.minor) return { kind: "current" };
  const parts = new Set<PlanPart>();
  for (let m = v.minor + 1; m <= current.minor; m++) for (const p of redo[current.major]?.[m] ?? []) parts.add(p);
  return { kind: "upgrade", redo: [...parts] };
}

/** Takes the room off `Memory.replanRooms` and says whether it was there (the caller then replans it at the current version). */
export function takeReplan(room: string): boolean {
  const list = Memory.replanRooms;
  if (!list?.includes(room)) return false;
  Memory.replanRooms = list.filter((r) => r !== room);
  if (Memory.replanRooms.length === 0) delete Memory.replanRooms;
  return true;
}
