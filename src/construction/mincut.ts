/**
 * Min-cut barrier planner, pure (no game objects). Finds the fewest buildable tiles that separate every
 * exit from the protected tiles, treating `isWall` tiles (terrain and kept leftover walls) as already
 * closed. Each tile is a node split in two (in -> out) with capacity 1 if a barrier can stand there,
 * else infinite; neighbours link out -> in with infinite capacity. Max flow by Dinic, then the cut is the
 * set of tiles whose in-node is reachable from the exits in the residual graph and whose out-node is not.
 */
import type { Point } from "./layout";

const SIZE = 50;
const TILES = SIZE * SIZE;
const INF = 1 << 28;
/** A cut wider than this means the protected area touches an exit (or a bad input): give up. */
const MAX_CUT = 200;

/** Walls and ramparts can stand only 2+ tiles from the room edge. */
export const canHoldBarrier = (x: number, y: number): boolean => x >= 2 && x <= 47 && y >= 2 && y <= 47;

class Graph {
  head: Int32Array;
  next: number[] = [];
  to: number[] = [];
  cap: number[] = [];
  level: Int32Array;
  iter: Int32Array;

  constructor(readonly n: number) {
    this.head = new Int32Array(n).fill(-1);
    this.level = new Int32Array(n);
    this.iter = new Int32Array(n);
  }

  add(u: number, v: number, c: number): void {
    this.to.push(v);
    this.cap.push(c);
    this.next.push(this.head[u]);
    this.head[u] = this.to.length - 1;
    this.to.push(u);
    this.cap.push(0);
    this.next.push(this.head[v]);
    this.head[v] = this.to.length - 1;
  }

  /** BFS levels from `s`; true when `t` is reachable. */
  bfs(s: number, t: number): boolean {
    this.level.fill(-1);
    const queue = new Int32Array(this.n);
    let qh = 0;
    let qt = 0;
    queue[qt++] = s;
    this.level[s] = 0;
    while (qh < qt) {
      const u = queue[qh++];
      for (let e = this.head[u]; e !== -1; e = this.next[e]) {
        const v = this.to[e];
        if (this.cap[e] > 0 && this.level[v] < 0) {
          this.level[v] = this.level[u] + 1;
          queue[qt++] = v;
        }
      }
    }
    return this.level[t] >= 0;
  }

  /** Iterative blocking-flow DFS (no recursion: paths can be thousands of nodes long). */
  augment(s: number, t: number): number {
    let total = 0;
    const stack: number[] = [];
    for (;;) {
      stack.length = 0;
      let u = s;
      while (u !== t) {
        let advanced = false;
        for (; this.iter[u] !== -1; this.iter[u] = this.next[this.iter[u]]) {
          const e = this.iter[u];
          const v = this.to[e];
          if (this.cap[e] > 0 && this.level[v] === this.level[u] + 1) {
            stack.push(e);
            u = v;
            advanced = true;
            break;
          }
        }
        if (advanced) continue;
        if (u === s) return total;
        this.level[u] = -1; // dead end
        const back = stack.pop()!;
        u = this.to[back ^ 1];
        this.iter[u] = this.next[this.iter[u]];
      }
      let f = INF;
      for (const e of stack) f = Math.min(f, this.cap[e]);
      for (const e of stack) {
        this.cap[e] -= f;
        this.cap[e ^ 1] += f;
      }
      total += f;
      if (total >= INF) return total;
    }
  }

  maxFlow(s: number, t: number): number {
    let flow = 0;
    while (this.bfs(s, t)) {
      this.iter.set(this.head);
      flow += this.augment(s, t);
      if (flow > MAX_CUT) return flow;
    }
    return flow;
  }
}

const DIRS = [
  [-1, -1], [0, -1], [1, -1],
  [-1, 0], [1, 0],
  [-1, 1], [0, 1], [1, 1],
];

/**
 * Tiles to close (wall or rampart) so no exit tile (or `from` tile, for an inner layer behind an outer
 * line) can reach any protected tile. Null when impossible (a protected tile is too close to an exit).
 * Empty when the room is already sealed. `noBarrier` tiles stay passable but never hold a barrier.
 * Among equal cuts, the one nearest the exits (or `from`) is returned.
 */
export function minCut(
  isWall: (x: number, y: number) => boolean,
  protect: readonly Point[],
  from?: readonly Point[],
  noBarrier?: (x: number, y: number) => boolean,
): Point[] | null {
  const S = 2 * TILES;
  const T = S + 1;
  const g = new Graph(2 * TILES + 2);
  const protectedTile = new Uint8Array(TILES);
  for (const p of protect) if (!isWall(p.x, p.y)) protectedTile[p.y * SIZE + p.x] = 1;
  const fromTile = new Uint8Array(TILES);
  for (const p of from ?? []) fromTile[p.y * SIZE + p.x] = 1;
  const isFrom = from
    ? (x: number, y: number) => fromTile[y * SIZE + x] === 1
    : (x: number, y: number) => x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1;

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      if (isWall(x, y) && !fromTile[i]) continue;
      const closable = canHoldBarrier(x, y) && !protectedTile[i] && !fromTile[i] && !(noBarrier && noBarrier(x, y));
      g.add(2 * i, 2 * i + 1, closable ? 1 : INF);
      if (isFrom(x, y)) g.add(S, 2 * i, INF);
      if (protectedTile[i]) g.add(2 * i + 1, T, INF);
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE || (isWall(nx, ny) && !fromTile[ny * SIZE + nx])) continue;
        g.add(2 * i + 1, 2 * (ny * SIZE + nx), INF);
      }
    }
  }

  const flow = g.maxFlow(S, T);
  if (flow > MAX_CUT) return null;
  g.bfs(S, T); // residual reachability from the exits (levels >= 0)
  const cut: Point[] = [];
  for (let i = 0; i < TILES; i++) {
    if (g.level[2 * i] >= 0 && g.level[2 * i + 1] < 0) cut.push({ x: i % SIZE, y: Math.floor(i / SIZE) });
  }
  return cut;
}
