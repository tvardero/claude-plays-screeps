import { mayRun, shed } from "./budget";
import { flushHistory } from "./history";
import { noteTickCpu } from "../history";
import { describeError, flushLogRing, log } from "./log";
import { recordProcess, writeStats } from "./stats";

export interface Process {
  name: string;
  /** Lower runs first. */
  priority: number;
  run(): void;
  /** Skip when the bucket is below this value. */
  minBucket?: number;
  /**
   * Survival-critical: runs up to the hard CPU budget (tickLimit minus a reserve). Others stop at the soft
   * budget, which shrinks with the bucket. See `core/budget.ts`.
   */
  critical?: boolean;
}

const failures: Record<string, number> = {};
/** Last tick a CPU-shedding WARN went out (rate limit). */
let lastShedWarn = -Infinity;
const SHED_WARN_EVERY = 100;

/** Runs each process in isolation so one failure never stops the tick. */
export function runTick(processes: Process[]): void {
  const ordered = [...processes].sort((a, b) => a.priority - b.priority);
  const throttled: string[] = [];
  for (const proc of ordered) {
    if (proc.minBucket !== undefined && Game.cpu.bucket < proc.minBucket) {
      recordProcess(proc.name, 0, "skipped");
      continue;
    }
    if (!mayRun(!!proc.critical)) {
      recordProcess(proc.name, 0, "throttled");
      throttled.push(proc.name);
      continue;
    }
    const start = Game.cpu.getUsed();
    try {
      proc.run();
      recordProcess(proc.name, Game.cpu.getUsed() - start, "ok");
    } catch (err) {
      failures[proc.name] = (failures[proc.name] ?? 0) + 1;
      recordProcess(proc.name, Game.cpu.getUsed() - start, "error");
      log.error(proc.name, `failed (${failures[proc.name]} since reset): ${describeError(err)}`);
    }
  }
  const shedNow = shed.time === Game.time && shed.rooms + shed.creeps > 0;
  if ((throttled.length > 0 || shedNow) && Game.time - lastShedWarn >= SHED_WARN_EVERY) {
    lastShedWarn = Game.time;
    const parts = [
      throttled.length > 0 ? `processes ${throttled.join(",")}` : "",
      shedNow ? `${shed.rooms} rooms, ${shed.creeps} creeps` : "",
    ].filter(Boolean);
    log.warn("cpu", `shedding work: ${parts.join("; ")} (used ${Game.cpu.getUsed().toFixed(1)}, bucket ${Game.cpu.bucket})`);
  }
  try {
    writeStats();
  } catch (err) {
    log.error("stats", describeError(err));
  }
  try {
    flushLogRing();
  } catch (err) {
    console.log(`log ring: ${describeError(err)}`);
  }
  try {
    noteTickCpu(Game.cpu.getUsed());
    flushHistory();
  } catch (err) {
    log.error("history", describeError(err));
  }
}
