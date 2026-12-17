import { LOG_SEGMENT, requestSegments } from "./segments";

export enum LogLevel {
  Debug = 0,
  Info = 1,
  Warn = 2,
  Error = 3,
}

const LABELS = ["DEBUG", "INFO", "WARN", "ERROR"];

function threshold(): number {
  return Memory.logLevel ?? LogLevel.Info;
}

/** WARN and ERROR lines kept in a ring buffer, persisted to segment 92 for checks between runs. */
export interface LogEntry {
  t: number;
  l: "WARN" | "ERROR";
  s: string;
  m: string;
}
const RING_SIZE = 100;
/** Longest message kept in the ring (stack traces are cut). */
const RING_MSG = 500;
const ring = { entries: [] as LogEntry[], loaded: false, dirty: false };

function write(level: LogLevel, scope: string, message: string): void {
  if (level >= LogLevel.Warn) {
    ring.entries.push({ t: Game.time, l: LABELS[level] as LogEntry["l"], s: scope, m: message.slice(0, RING_MSG) });
    if (ring.entries.length > RING_SIZE) ring.entries.splice(0, ring.entries.length - RING_SIZE);
    ring.dirty = true;
  }
  if (level < threshold()) return;
  console.log(`[${Game.time}] ${LABELS[level]} ${scope}: ${message}`);
}

/**
 * Called once per tick at the end: after a global reset, merges the persisted ring once the segment is
 * readable, then writes the ring back when it changed.
 */
export function flushLogRing(): void {
  if (!ring.loaded) {
    requestSegments();
    const raw = RawMemory.segments[LOG_SEGMENT];
    if (raw === undefined) return; // not readable yet; keep collecting in the heap
    let old: LogEntry[];
    try {
      old = raw ? (JSON.parse(raw) as { entries: LogEntry[] }).entries ?? [] : [];
    } catch {
      old = [];
    }
    ring.entries = [...old, ...ring.entries].slice(-RING_SIZE);
    ring.loaded = true;
    ring.dirty = true;
  }
  if (!ring.dirty) return;
  RawMemory.segments[LOG_SEGMENT] = JSON.stringify({ entries: ring.entries });
  ring.dirty = false;
}

export const log = {
  debug: (scope: string, msg: string) => write(LogLevel.Debug, scope, msg),
  info: (scope: string, msg: string) => write(LogLevel.Info, scope, msg),
  warn: (scope: string, msg: string) => write(LogLevel.Warn, scope, msg),
  error: (scope: string, msg: string) => write(LogLevel.Error, scope, msg),
};

export function describeError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  return String(err);
}
