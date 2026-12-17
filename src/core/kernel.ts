import { describeError, flushLogRing, log } from "./log";
import { recordProcess, writeStats } from "./stats";

export interface Process {
  name: string;
  /** Lower runs first. */
  priority: number;
  run(): void;
  /** Skip when the bucket is below this value. */
  minBucket?: number;
}

const failures: Record<string, number> = {};

/** Runs each process in isolation so one failure never stops the tick. */
export function runTick(processes: Process[]): void {
  const ordered = [...processes].sort((a, b) => a.priority - b.priority);
  for (const proc of ordered) {
    if (proc.minBucket !== undefined && Game.cpu.bucket < proc.minBucket) {
      recordProcess(proc.name, 0, "skipped");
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
}
