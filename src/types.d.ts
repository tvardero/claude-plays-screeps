/** A task (src/tasks.ts), flat: `type` picks the logic, `target` the target's id (fixed at assignment), `since` the
 * start tick, other fields are type-specific. */
interface CreepTask {
  type: string;
  target?: string;
  since: number;
  /** Why it was given: the pool condition name, or "spawn", "outdated", "hauler pickup", "no source". */
  reason?: string;
  /** repair: stop at this many hits. */
  until?: number;
  /** harvest: the reserved tile next to the source (none for the +1 overflow creep). */
  x?: number;
  y?: number;
  /** Remote tasks (remote_mine, reserve, remote_defend): the room they work in (the target may be out of sight). */
  room?: string;
  /** remote_defend: tick since which the room has been clear of enemies and cores. */
  clear?: number;
}

/** Creep memory is only role, home room and tasks; the tasks drive behavior. */
interface CreepMemory {
  role: string;
  homeRoom: string;
  /** What the creep does now. None: the creep is free and its pool (src/pools.ts) assigns one. */
  currentTask?: CreepTask;
  /** Workers and haulers: the task predicted to follow; revalidated and promoted when currentTask ends. */
  nextTask?: CreepTask;
}

interface Memory {
  version?: number;
  logLevel?: number;
  /** Feature names (see src/core/features.ts) switched off by hand. */
  disabledFeatures?: string[];
  /** Draw creep paths with RoomVisual (costs CPU). */
  visualizePaths?: boolean;
  /** Stop generating pixels from a full CPU bucket. */
  disablePixels?: boolean;
  /** Stop selling pixels on the market (src/market.ts). */
  disablePixelSales?: boolean;
  /** Show the task bubble every tick, not only when the task changes. */
  sayEveryTick?: boolean;
  /** Players whose creeps are friendly: never shot, healed by towers. An ally that attacks the controller or damages a non-decaying structure is removed. */
  allies?: string[];
  /** Barrier lines per room, outer included (default 2); a change replans defense. */
  barrierLines?: number;
  /** Rooms (owned or remote) to replan from scratch at the current planner version; each is removed once done. */
  replanRooms?: string[];
  /** Room that creeps of role `scout` walk to and watch (src/roles/scout.ts). */
  scoutRoom?: string;
  /** Raid squad (src/raid.ts): melee raiders from `home` attack `room`. Delete it to call them home for recycling. */
  raid?: RaidMemory;
  /** Show task bubbles to other players too. */
  publicSay?: boolean;
  /** Remote mining: home room -> neighbor rooms to mine (src/remote.ts). Unset: no remote mining. */
  remoteRooms?: Record<string, string[]>;
  /** Remote room state kept by src/remote.ts (sources, controller, danger), by remote room name. */
  remotes?: Record<string, RemoteMemory>;
  /** History log index (src/core/history.ts); the lines live in raw segments 60-67 and 70-89. */
  history?: {
    creep?: HistoryIndex;
    build?: HistoryIndex;
    colony?: HistoryIndex;
    /** Construction sites placed and not yet resolved: "room:x,y:type" -> "placedTick|why". */
    sites?: Record<string, string>;
  };
}

/** A history page: [segment, sequence number, lines]. */
type HistoryPage = [number, number, number];

interface HistoryIndex {
  /** Lines kept at most (10000, shrinks to 200 under memory pressure). */
  cap: number;
  /** Sequence number of the newest page. */
  seq: number;
  /** Pages, oldest first. */
  pages: HistoryPage[];
}

interface RoomMemory {
  /** Last seen controller level, to detect level-ups. */
  rcl?: number;
  /** Incoming nukes: "x,y,landingTick,launchRoom". Cleared when none are left. */
  nukes?: string[];
  /** Tick DEFENSE mode started (src/defense.ts); absent in PEACE mode. */
  defense?: number;
}

/** What the bot knows about a remote room (src/remote.ts). */
interface RemoteMemory {
  /** Sources: id, position and path length from the home spawn. */
  sources?: { id: string; x: number; y: number; d: number }[];
  /** Controller id and position. */
  ctrl?: { id: string; x: number; y: number };
  /** Our reservation ticks left, as of `seen`. */
  reserved?: number;
  /** Energy left to loot in abandoned hostile structures, as of `seen`. */
  loot?: number;
  /** Tick the room was last seen. */
  seen?: number;
  /** Planner version the room's remote layout (roads) was planned with, `vMAJOR.MINOR` (src/construction/version.ts). */
  ver?: string;
  /** Another player holds or reserves the controller: remote creeps stay home and none are spawned until this tick. */
  unsafeUntil?: number;
  /** Enemy combat force last seen in the room, kept until `until` (its longest-lived attacker's end) or until the room is seen clear. */
  danger?: { dps: number; heal: number; hits: number; until: number };
  /** An invader core was seen at the last scan (a remote defender is sent to kill it). */
  core?: boolean;
}

/** A manual raid (src/raid.ts). Set by hand: room, home, and optionally size, rally, notBefore. */
interface RaidMemory {
  /** Room to attack. */
  room: string;
  /** Owned room that spawns the raiders. */
  home: string;
  /** Raiders to gather before launching (default 2). */
  size?: number;
  /** Room to gather in and fall back to (default: home). */
  rally?: string;
  /** Do not launch before this tick (e.g. when the target's safe mode locks). */
  notBefore?: number;
  /** Attack even while the owner can still start a safe mode (a safe mode that is on still makes the squad pull back). */
  ignoreSafeMode?: boolean;
  /** Set by the bot: tick the squad left the rally room. No more raiders are spawned. */
  launched?: number;
  /** Set by the bot: the squad waits in the rally room until this tick (after a retreat). */
  holdUntil?: number;
  /** Set by the bot: tick nothing was left to hit; raiders go home to be recycled. */
  done?: number;
}
