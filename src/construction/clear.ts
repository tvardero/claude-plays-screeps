/**
 * Clearing planned tiles: structures of other players (and leftovers nobody owns) that stand where the plan
 * puts something are removed with `destroy()`, once their energy has been taken. Ruins never block a site.
 */

/** A structure on a planned tile, as far as clearing cares. `my`: undefined for ownerless types (roads, walls, containers). */
export interface TileStructure {
  type: StructureConstant;
  my?: boolean;
  energy: number;
}

/** keep: no conflict. own: ours (or a wall), the tile is taken. remove: destroy it. wait: remove once its energy is taken. */
export type Clear = "keep" | "own" | "remove" | "wait";

/** Never removed, whoever owns them. */
const PERMANENT: string[] = ["controller", "portal", "keeperLair", "powerBank", "invaderCore"];
const WALKABLE: string[] = ["road", "container", "rampart"];

/**
 * What to do with `s` before a `type` site goes on its tile. `plannedRoad`: the tile is on a planned road, so a road
 * there stays; any other road gives way to a building (own roads too: they were laid before the tile became a slot). Pure.
 */
export function clearFor(type: BuildableStructureConstant, s: TileStructure, plannedRoad: boolean): Clear {
  if (PERMANENT.includes(s.type)) return "own";
  const drained = (): Clear => (s.energy > 0 ? "wait" : "remove");
  if (s.my === false) return drained();
  if (s.my === true) return s.type === "rampart" || type === "rampart" ? "keep" : "own";
  // Ownerless: walls belong to the defense plan; roads and containers from earlier owners give way.
  if (type === "rampart" || s.type === type) return "keep";
  if (s.type === "constructedWall") return "own";
  if (s.type === "road") return WALKABLE.includes(type) ? "keep" : plannedRoad ? "own" : "remove";
  if (s.type === "container") return drained();
  return "own";
}

/** Hostile-owned structure: planning treats its tile as free, since it is removed when the tile is needed. */
export const isForeign = (s: Structure): boolean => "my" in s && (s as OwnedStructure).my === false;
