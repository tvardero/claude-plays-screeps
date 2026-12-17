import { dropSegment, requestSegments, wantSegment } from "./segments";

/**
 * Append-only history logs (creep tasks, construction) kept as pages of newline-joined lines in raw segments.
 * Memory holds only a small index (`Memory.history`): Memory is parsed every tick, segments are not. The heap
 * holds just the newest page of each log. See the Logging-and-stats wiki page for the line formats.
 */
export const HISTORY_MAX = 10000;
export const HISTORY_MIN = 200;
/** Memory size limit (2 MB). */
export const MEMORY_LIMIT = 2 * 1024 * 1024;
/** A segment holds at most 100 KB; leave room for the header line. */
const PAGE_CHARS = 100 * 1024 - 200;
/** Ticks between writes of the newest page. */
const FLUSH_EVERY = 5;
/** Ticks between memory pressure checks. */
const PRESSURE_EVERY = 100;
/** Cleared (dropped) pages written per tick at most: the engine saves at most 10 segments a tick. */
const MAX_CLEARS = 2;

export type HistoryName = "creep" | "build" | "colony";

/** Lines per page: small caps get small pages, so dropping a whole page stays gradual. */
export function pageLines(cap: number): number {
  return Math.max(40, Math.floor(cap / 5));
}

/**
 * Memory pressure, 0..1: the larger of Memory size against its 2 MB limit and heap use against the heap limit.
 * Pure; exported for tests.
 */
export function pressure(memoryBytes: number, heapUsed?: number, heapLimit?: number): number {
  const mem = memoryBytes / MEMORY_LIMIT;
  const heap = heapUsed !== undefined && heapLimit ? heapUsed / heapLimit : 0;
  return Math.max(mem, heap);
}

/**
 * Next cap for a pressure reading: above 0.8 shrinks by a fifth (down to 200), below 0.6 grows back by a
 * tenth (up to 10000), between holds. Pure; exported for tests.
 */
export function nextCap(cap: number, p: number): number {
  if (p > 0.8) return Math.max(HISTORY_MIN, Math.floor(cap * 0.8));
  if (p < 0.6) return Math.min(HISTORY_MAX, cap + Math.ceil(cap / 10));
  return cap;
}

/**
 * Oldest pages to drop so the line total stays within `cap` (the newest page always stays).
 * Pure; exported for tests. `pages` are `[segment, seq, lines]`, oldest first.
 */
export function pagesToDrop(pages: HistoryPage[], cap: number): number {
  let total = pages.reduce((s, p) => s + p[2], 0);
  let n = 0;
  while (pages.length - n > 1 && total > cap) total -= pages[n++][2];
  return n;
}

/** Keeps a field free of the separators of the line format. */
export function field(v: unknown): string {
  return String(v ?? "").replace(/[|\n]/g, "/");
}

export class SegmentLog {
  private text = "";
  private lines = 0;
  private pending: string[] = [];
  private loaded = false;
  private writeDue = false;
  private clears = new Set<number>();

  constructor(
    readonly name: HistoryName,
    readonly segments: number[],
  ) {}

  index(): HistoryIndex {
    const h = (Memory.history ??= {});
    return (h[this.name] ??= { cap: HISTORY_MAX, seq: 0, pages: [] });
  }

  /** Queues a line; it reaches the page at the end of the tick. */
  push(line: string): void {
    this.pending.push(line);
  }

  /** Lines held now (persisted pages plus queued). */
  size(): number {
    return this.index().pages.reduce((s, p) => s + p[2], 0) + this.pending.length;
  }

  private header(seq: number): string {
    return `#${this.name} ${seq}`;
  }

  /** After a global reset, reads the newest page back before appending to it. False while not readable yet. */
  private load(): boolean {
    if (this.loaded) return true;
    const last = this.index().pages[this.index().pages.length - 1];
    if (last) {
      wantSegment(last[0]);
      requestSegments();
      const raw = RawMemory.segments[last[0]];
      if (raw === undefined) return false;
      dropSegment(last[0]);
      const head = this.header(last[1]);
      if (raw === head || raw.startsWith(`${head}\n`)) {
        this.text = raw;
        this.lines = raw === head ? 0 : raw.split("\n").length - 1;
      } else {
        // Never written (reset before the first flush): the page starts empty.
        this.text = head;
        this.lines = 0;
      }
      last[2] = this.lines;
    }
    this.loaded = true;
    return true;
  }

  private openPage(idx: HistoryIndex): void {
    const cur = idx.pages[idx.pages.length - 1];
    if (cur && this.writeDue) {
      RawMemory.segments[cur[0]] = this.text;
      this.writeDue = false;
    }
    const used = new Set(idx.pages.map((p) => p[0]));
    let seg = this.segments.find((s) => !used.has(s));
    if (seg === undefined) {
      const oldest = idx.pages.shift()!;
      seg = oldest[0];
    }
    this.clears.delete(seg);
    idx.seq++;
    idx.pages.push([seg, idx.seq, 0]);
    this.text = this.header(idx.seq);
    this.lines = 0;
  }

  /** Called once per tick at the end: appends queued lines, trims to the cap, writes pages. */
  flush(): void {
    if (!this.load()) return;
    const idx = this.index();
    if (Game.time % PRESSURE_EVERY === 0) {
      const heap = Game.cpu.getHeapStatistics?.();
      idx.cap = nextCap(idx.cap, pressure(RawMemory.get().length, heap?.used_heap_size, heap?.heap_size_limit));
    }
    if (this.pending.length > 0) {
      const perPage = pageLines(idx.cap);
      for (const line of this.pending) {
        const cur = idx.pages[idx.pages.length - 1];
        if (!cur || this.lines >= perPage || this.text.length + line.length + 1 > PAGE_CHARS) this.openPage(idx);
        this.text += `\n${line}`;
        this.lines++;
        idx.pages[idx.pages.length - 1][2] = this.lines;
        this.writeDue = true;
      }
      this.pending = [];
    }
    const drop = pagesToDrop(idx.pages, idx.cap);
    for (const p of idx.pages.splice(0, drop)) this.clears.add(p[0]);
    const cur = idx.pages[idx.pages.length - 1];
    if (cur && this.writeDue && Game.time % FLUSH_EVERY === 0) {
      RawMemory.segments[cur[0]] = this.text;
      this.writeDue = false;
    }
    let cleared = 0;
    for (const seg of this.clears) {
      if (cleared++ >= MAX_CLEARS) break;
      RawMemory.segments[seg] = "";
      this.clears.delete(seg);
    }
  }
}

/** Creep task history: segments 70-81. */
export const creepHistory = new SegmentLog("creep", [70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81]);
/** Construction history (plans, sites): segments 82-89. */
export const buildHistory = new SegmentLog("build", [82, 83, 84, 85, 86, 87, 88, 89]);

/** Colony history (controller progress, safe mode, CPU bucket): segments 60-67. */
export const colonyHistory = new SegmentLog("colony", [60, 61, 62, 63, 64, 65, 66, 67]);

export function flushHistory(): void {
  creepHistory.flush();
  buildHistory.flush();
  colonyHistory.flush();
}
